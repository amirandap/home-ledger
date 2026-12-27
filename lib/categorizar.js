'use strict'
/**
 * Lo que falta categorizar, agrupado por comercio: decidir una vez por comercio
 * y no una vez por movimiento. Cada grupo trae la categoría que ya usas para ese
 * mismo comercio, o la de tu regla, y el texto que serviría como regla nueva.
 */
const db = require('../db')
const { HttpError, campo } = require('./http')
const { r2, cargarTasas } = require('./dinero')
const { sqlISO, sqlMes, mesActual } = require('./fechas')
const { JOIN_CUENTA, SQL_CUENTA } = require('./cuentas')
const { arbolCategorias, COMERCIO } = require('./finanzas')
const { reglasPara, invalidarReglas } = require('./reglas')
const { AVISO_VIVO, ORIGEN_AVISOS, TIPOS, armarFiltro } = require('./movimientos')

const GRUPOS_MAX = 500
const PATRON_MIN = 4
const MAYORIA = 0.6 // parte de los movimientos ya categorizados que debe coincidir para sugerir esa categoría

const CLAVE = `COALESCE(${COMERCIO}, '')`
const PENDIENTE = "m.categoria_id IS NULL AND COALESCE(m.tipo,'') <> 'transferencia'"
const SIN_TIPO = `COALESCE(m.tipo,'') NOT IN (${TIPOS.map(t => `'${t}'`).join(',')})`

/** Igual que compara la base (utf8mb4_general_ci): sin mayúsculas, acentos ni espacios al final. */
const plano = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trimEnd()

/** Lo que tienen en común los conceptos de un grupo, sin el número del final: 'LAVANDERIA 0421' → 'LAVANDERIA'. */
function patronDe(primero, ultimo) {
  let i = 0
  while (i < primero.length && primero[i].toUpperCase() === ultimo[i]?.toUpperCase()) i++
  const comun = primero.slice(0, i).trim()
  const limpio = comun.replace(/[\s#*.,:/-]*\d*$/, '').trim()
  return [limpio, comun, primero.trim()].find(p => p.length >= PATRON_MIN) || primero.trim()
}

/** Categoría que ya tiene la mayoría de los movimientos de cada comercio. */
async function historial() {
  const filas = await db.query(`SELECT ${CLAVE} AS comercio, m.categoria_id, COUNT(*) AS n FROM tr_movimientos m WHERE m.categoria_id IS NOT NULL GROUP BY comercio, m.categoria_id`)
  const porComercio = new Map()
  for (const f of filas) {
    const k = plano(f.comercio)
    const c = porComercio.get(k) || { n: 0, total: 0, categoria_id: null }
    c.total += f.n
    if (f.n > c.n) { c.n = f.n; c.categoria_id = f.categoria_id }
    porComercio.set(k, c)
  }
  return k => { const c = porComercio.get(k); return c && k && c.n / c.total >= MAYORIA ? c.categoria_id : null }
}

/** GET /movimientos/grupos: acepta los filtros de la lista, casi siempre solo `q`. */
async function grupos(q) {
  const [arbol, tasas] = await Promise.all([arbolCategorias(), cargarTasas()])
  const filtro = await armarFiltro({ ...q, categoria: 'ninguna', tipo: 'gasto,ingreso,nomina,ninguno' }, arbol, tasas.tasa(mesActual()).valor)
  const [filas, deAntes] = await Promise.all([
    db.query(`
      SELECT ${CLAVE} AS comercio, COALESCE(m.moneda,'DOP') AS mon, ${sqlMes('m.fecha')} AS mes, ${SQL_CUENTA} AS cuenta, COUNT(*) AS n, SUM(m.monto) AS total,
             MIN(m.concepto) AS primero, MAX(m.concepto) AS ultimo, MAX(${sqlISO('m.fecha')}) AS fecha
        FROM ${ORIGEN_AVISOS} m ${JOIN_CUENTA} ${filtro.sql} GROUP BY comercio, mon, mes, cuenta`, filtro.args),
    historial(),
  ])
  const porClave = new Map()
  for (const f of filas) {
    const k = plano(f.comercio)
    if (!porClave.has(k)) porClave.set(k, { comercio: f.comercio, n: 0, total: 0, fecha: '', primero: f.primero || '', ultimo: f.ultimo || '', cuentas: new Set(), monedas: new Map() })
    const g = porClave.get(k)
    g.n += f.n
    g.total += tasas.aDop(f.total, f.mon, f.mes || '') || 0
    g.monedas.set(f.mon, r2((g.monedas.get(f.mon) || 0) + f.total))
    if ((f.fecha || '') > g.fecha) g.fecha = f.fecha
    if (f.primero && f.primero < g.primero) g.primero = f.primero
    if (f.ultimo && f.ultimo > g.ultimo) g.ultimo = f.ultimo
    if (f.cuenta) g.cuentas.add(f.cuenta)
  }
  const lista = await Promise.all([...porClave].map(async ([k, g]) => {
    const regla = (await reglasPara(g.primero))[0]
    const usual = regla ? null : deAntes(k)
    const monedas = [...g.monedas]
    return {
      comercio: g.comercio, concepto: g.primero, n: g.n, total_dop: r2(g.total), fecha: g.fecha || null, cuentas: [...g.cuentas],
      monto: monedas.length === 1 ? { valor: monedas[0][1], moneda: monedas[0][0] } : { valor: r2(g.total), moneda: 'DOP' },
      patron: patronDe(g.primero, g.ultimo),
      sugerida: regla ? { categoria_id: regla.categoria_id, por: 'regla' } : usual ? { categoria_id: usual, por: 'historial' } : null,
    }
  }))
  lista.sort((a, b) => Math.abs(b.total_dop) - Math.abs(a.total_dop))
  return { grupos: lista.slice(0, GRUPOS_MAX), total: lista.length, movimientos: lista.reduce((a, g) => a + g.n, 0) }
}

/**
 * Categoriza grupos completos: [{ comercio, categoria_id, regla? }]. Solo toca lo
 * que sigue sin categoría. Con `regla` guarda ese texto para los próximos.
 * Devuelve los ids cambiados y las reglas nuevas, para poder deshacer.
 */
async function asignar(entrada) {
  if (!Array.isArray(entrada) || !entrada.length || entrada.length > GRUPOS_MAX) throw new HttpError(400, `Elige entre 1 y ${GRUPOS_MAX} comercios`)
  const { porId } = await arbolCategorias()
  const lista = entrada.map(g => {
    const categoria = campo.entero(g?.categoria_id, 'la categoría')
    if (!porId.has(categoria)) throw new HttpError(400, 'Esa categoría no existe')
    if (typeof g.comercio !== 'string') throw new HttpError(400, 'Falta el comercio')
    const regla = campo.texto(g.regla, 'el texto de la regla', { max: 200, opcional: true })
    if (regla && regla.length < 2) throw new HttpError(400, 'El texto de la regla necesita al menos 2 caracteres')
    return { comercio: g.comercio, categoria, regla }
  })
  const comercios = lista.map(g => g.comercio)
  const signos = comercios.map(() => '?').join(',')
  const ids = []
  const reglas = []
  const reglasAntes = [] // las que ya existían, para poder deshacer
  await db.transaction(async tx => {
    for (const [tabla, signo, vivo] of [['tr_movimientos', 1, ''], ['tr_avisos', -1, `AND m.${AVISO_VIVO}`]]) {
      // FIELD compara como la base: así "Café" y "CAFE" caen en el mismo grupo que se vio en pantalla.
      const filas = await tx.query(`SELECT m.id, FIELD(${CLAVE}, ${signos}) AS i FROM ${tabla} m WHERE ${PENDIENTE} ${vivo} AND ${CLAVE} IN (${signos}) FOR UPDATE`, [...comercios, ...comercios])
      const porCategoria = Map.groupBy(filas, f => lista[f.i - 1].categoria)
      for (const [categoria, suyas] of porCategoria) {
        for (let i = 0; i < suyas.length; i += 1000) {
          const lote = suyas.slice(i, i + 1000).map(f => f.id)
          await tx.run(`UPDATE ${tabla} SET categoria_id = ? WHERE id IN (${lote.map(() => '?').join(',')})`, [categoria, ...lote])
        }
        ids.push(...suyas.map(f => f.id * signo))
      }
    }
    for (const g of lista) {
      if (!g.regla) continue
      const antes = await tx.get('SELECT id, categoria_id, enabled FROM tr_cat_rules WHERE pattern = ?', [g.regla])
      if (antes) reglasAntes.push({ ...antes, enabled: !!antes.enabled })
      const r = await tx.run('INSERT INTO tr_cat_rules (pattern, categoria_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE categoria_id = VALUES(categoria_id), enabled = 1', [g.regla, g.categoria])
      if (r.affectedRows === 1 && r.insertId) reglas.push(r.insertId)
    }
  })
  invalidarReglas()
  return { cambiados: ids.length, ids, reglas, reglas_antes: reglasAntes }
}

/** Contadores de las pestañas de Movimientos. */
async function pendientes() {
  const contar = (tabla, donde = '') => db.get(`SELECT SUM(${PENDIENTE}) AS sin_categoria, SUM(${SIN_TIPO}) AS sin_tipo FROM ${tabla} m ${donde}`)
  const [m, a] = await Promise.all([contar('tr_movimientos'), contar('tr_avisos', `WHERE m.${AVISO_VIVO}`)])
  return { sin_categoria: Number(m.sin_categoria) + Number(a.sin_categoria), sin_tipo: Number(m.sin_tipo) + Number(a.sin_tipo) }
}

module.exports = { grupos, asignar, pendientes, patronDe }
