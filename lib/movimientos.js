'use strict'
/**
 * Lectura y edición de movimientos. Es el detalle de toda la app: cualquier
 * cifra de otra pantalla se abre como un filtro de esta lista.
 *
 * Con `avisos` se suman los avisos sin confirmar. Vienen con `es_aviso: true` y
 * el id en negativo; se pueden categorizar igual que un movimiento.
 */
const db = require('../db')
const { HttpError, campo } = require('./http')
const { r2, cargarTasas } = require('./dinero')
const { isoDeDmy, sqlISO, sqlMes, esISO, esMes, mesActual, mesDe } = require('./fechas')
const { JOIN_CUENTA, SQL_CUENTA } = require('./cuentas')
const { arbolCategorias, COMERCIO } = require('./finanzas')
const { deMovimiento } = require('./documentos')
const { soltarCargos } = require('./amazon')
const { reglasPara } = require('./reglas')

const TIPOS = ['gasto', 'ingreso', 'nomina', 'transferencia']
const LOTE_MAX = 5000
const CSV_MAX = 50_000
// Uno sin liquidar nunca se cobró: no es gasto. Se resuelve en Conciliación.
const AVISO_VIVO = "estado = 'pendiente'"
// Lleva un parámetro: la tasa para los meses que no tienen la suya.
const EN_DOP = `m.monto * CASE WHEN m.moneda = 'USD' THEN COALESCE((SELECT t.usd_dop FROM tr_tasas_cambio t WHERE t.mes = ${sqlMes('m.fecha')}), ?) ELSE 1 END`
const ORDEN = { fecha: sqlISO('m.fecha'), monto: EN_DOP, concepto: 'm.concepto', cuenta: SQL_CUENTA }

/** '1,234.50', 'RD$ 1234', '-15.99' → monto absoluto. Sin centavos vale cualquier fracción de ese peso. */
function montoBuscado(texto) {
  const m = /^[-\u2212]?\s*(?:RD|US)?\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?$/i.exec(texto)
  return m && { valor: Number(m[1].replace(/,/g, '') + (m[2] || '')), margen: m[2] ? 0.005 : 1 }
}

const escaparLike = t => t.replace(/[\\%_]/g, c => `\\${c}`)

/** Los cargos iguales de un mismo día se guardan numerados: 'UBER', 'UBER (2)'. Todos son el mismo concepto. */
function mismoConcepto(concepto, columna = 'concepto') {
  const base = concepto.replace(/ \(\d{1,2}\)$/, '')
  return { sql: `(${columna} = ? OR (${columna} LIKE ? AND ${columna} REGEXP ' [(][0-9]{1,2}[)]$' AND CHAR_LENGTH(${columna}) <= ?))`, args: [base, `${escaparLike(base)} (%)`, base.length + 5] }
}

/** Una categoría con todas sus descendientes. */
function conDescendientes(porId, id) {
  const out = [id]
  for (let i = 0; i < out.length; i++) for (const c of porId.values()) if (c.parent_id === out[i] && !out.includes(c.id)) out.push(c.id)
  return out
}

/**
 * Filtros de la URL → WHERE. Todos se combinan con AND:
 *   q             texto en concepto, beneficiario o destino, o un monto ('1,250' o '1250.75')
 *   categoria     id (incluye subcategorías) o 'ninguna'
 *   exacta        1 = solo lo puesto directo en esa categoría, sin sus subcategorías
 *   cuenta        id de cuenta; terminal, un terminal suelto
 *   tipo          lista separada por comas; 'ninguno' = sin tipo
 *   desde, hasta  AAAA-MM o AAAA-MM-DD, inclusive
 *   signo         'entra' | 'sale'
 *   min, max      monto absoluto, en RD$ (lo que está en US$ se convierte)
 *   comercio      nombre normalizado exacto
 *   concepto      concepto exacto
 *   archivo       id del estado del que salió
 */
async function armarFiltro(q, arbol, tasaHoy) {
  const donde = []
  const args = []
  const y = (sql, ...a) => { donde.push(sql); args.push(...a) }

  const texto = campo.texto(q.q, 'q', { max: 120, opcional: true })
  if (texto) {
    const like = `%${escaparLike(texto)}%`
    const monto = montoBuscado(texto)
    y(`(m.concepto LIKE ? OR m.beneficiario LIKE ? OR m.destino LIKE ?${monto ? ' OR ABS(ABS(m.monto) - ?) < ?' : ''})`, like, like, like, ...(monto ? [monto.valor, monto.margen] : []))
  }
  if (q.categoria === 'ninguna') y('m.categoria_id IS NULL')
  else if (q.categoria) {
    const cat = campo.entero(q.categoria, 'categoria')
    const ids = campo.booleano(q.exacta) ? [cat] : conDescendientes(arbol.porId, cat)
    y(`m.categoria_id IN (${ids.map(() => '?').join(',')})`, ...ids)
  }
  if (q.cuenta) y('bc.cuenta_id = ?', campo.entero(q.cuenta, 'cuenta'))
  if (q.terminal) y('m.banco = ?', campo.texto(q.terminal, 'terminal'))
  if (q.tipo) {
    const tipos = String(q.tipo).split(',').map(t => campo.opcion(t, 'tipo', [...TIPOS, 'ninguno']))
    const reales = tipos.filter(t => t !== 'ninguno')
    const partes = []
    if (reales.length) { partes.push(`m.tipo IN (${reales.map(() => '?').join(',')})`); args.push(...reales) }
    if (tipos.includes('ninguno')) partes.push(`COALESCE(m.tipo,'') NOT IN (${TIPOS.map(t => `'${t}'`).join(',')})`)
    donde.push(`(${partes.join(' OR ')})`)
  }
  for (const [k, op, dia] of [['desde', '>=', '01'], ['hasta', '<=', '31']]) {
    if (!q[k]) continue
    if (!esISO(q[k]) && !esMes(q[k])) throw new HttpError(400, `${k} debe ser AAAA-MM o AAAA-MM-DD`)
    y(`${sqlISO('m.fecha')} ${op} ?`, q[k].length === 7 ? `${q[k]}-${dia}` : q[k])
  }
  if (q.signo) y(campo.opcion(q.signo, 'signo', ['entra', 'sale']) === 'entra' ? 'm.monto > 0' : 'm.monto < 0')
  const min = campo.numero(q.min, 'min', { min: 0, opcional: true })
  const max = campo.numero(q.max, 'max', { min: 0, opcional: true })
  if (min !== null) y(`ABS(${EN_DOP}) >= ?`, tasaHoy, min)
  if (max !== null) y(`ABS(${EN_DOP}) <= ?`, tasaHoy, max)
  if (q.comercio) y(`${COMERCIO} = ?`, campo.texto(q.comercio, 'comercio', { max: 500 }))
  if (q.concepto) { const c = mismoConcepto(campo.texto(q.concepto, 'concepto', { max: 1000 }), 'm.concepto'); y(c.sql, ...c.args) }
  if (q.archivo) y('m.file_id = ?', campo.entero(q.archivo, 'archivo'))
  return { sql: donde.length ? `WHERE ${donde.join(' AND ')}` : '', args }
}

// En un aviso `banco` es el nombre del banco; su terminal resuelto va aparte.
const ORIGEN_AVISOS = `(
  SELECT v.id, v.fecha, v.concepto, v.monto, v.moneda, v.tipo, v.categoria_id, v.concepto_norm, v.beneficiario, v.destino, v.file_id,
         v.es_aviso, v.aviso_estado, CASE WHEN v.es_aviso = 1 THEN COALESCE(a.terminal, a.banco) ELSE v.banco END AS banco
    FROM tr_v_movimientos_con_avisos v LEFT JOIN tr_avisos a ON v.es_aviso = 1 AND a.id = -v.id
   WHERE v.es_aviso = 0 OR a.${AVISO_VIVO})`

function vestir(m, arbol) {
  const rubro = arbol.rubroDe(m.categoria_id)
  const propia = arbol.porId.get(m.categoria_id)
  return {
    id: m.id, fecha: isoDeDmy(m.fecha), concepto: m.concepto, monto: m.monto, moneda: m.moneda || 'DOP', tipo: m.tipo || null,
    categoria_id: m.categoria_id ?? null, rubro_id: rubro?.id ?? null, categoria: rubro?.nombre ?? null, color: rubro?.color ?? null,
    sub_categoria: propia && propia !== rubro ? propia.nombre : null,
    cuenta_id: m.cuenta_id ?? null, cuenta: m.cuenta, terminal: m.banco, archivo_id: m.file_id ?? null,
    es_aviso: !!m.es_aviso, aviso_estado: m.aviso_estado || null,
  }
}

/** Todo lo que comparten la lista, el CSV y "elegir todos": origen, filtro y orden. */
async function preparar(q) {
  const [arbol, tasas] = await Promise.all([arbolCategorias(), cargarTasas()])
  const tasaHoy = tasas.tasa(mesActual()).valor
  const { sql, args } = await armarFiltro(q, arbol, tasaHoy)
  const campoOrden = campo.opcion(q.orden, 'orden', Object.keys(ORDEN), { opcional: true }) || 'fecha'
  const dir = campo.opcion(q.dir, 'dir', ['asc', 'desc'], { opcional: true }) || 'desc'
  return {
    arbol, tasas, args,
    desde: `FROM ${campo.booleano(q.avisos) ? ORIGEN_AVISOS : 'tr_movimientos'} m ${JOIN_CUENTA} ${sql}`,
    orden: `ORDER BY ${ORDEN[campoOrden]} ${dir}, m.id ${dir}`,
    argsOrden: campoOrden === 'monto' ? [tasaHoy] : [],
  }
}
const COLUMNAS = `m.*, bc.cuenta_id, ${SQL_CUENTA} AS cuenta`

async function listar(q) {
  const limit = campo.entero(q.limit, 'limit', { min: 1, max: 500, opcional: true }) || 100
  const offset = campo.entero(q.offset, 'offset', { min: 0, opcional: true }) || 0
  const { arbol, tasas, args, desde, orden, argsOrden } = await preparar(q)
  const [filas, sumas] = await Promise.all([
    db.query(`SELECT ${COLUMNAS} ${desde} ${orden} LIMIT ${limit} OFFSET ${offset}`, [...args, ...argsOrden]),
    db.query(`SELECT COALESCE(m.moneda,'DOP') AS moneda, substr(m.fecha,7,4)||'-'||substr(m.fecha,4,2) AS mes, COALESCE(m.tipo,'') = 'transferencia' AS transferencia, COUNT(*) AS n,
                     SUM(CASE WHEN m.monto > 0 THEN m.monto ELSE 0 END) AS entra, SUM(CASE WHEN m.monto < 0 THEN -m.monto ELSE 0 END) AS sale ${desde} GROUP BY moneda, mes, transferencia`, args),
  ])
  // En RD$, con la tasa del mes de cada movimiento. Las transferencias van aparte.
  const vacio = () => ({ n: 0, entra: 0, sale: 0 })
  const real = vacio()
  const transferencias = vacio()
  let enUsd = 0
  let sinConvertir = 0
  for (const s of sumas) {
    const t = s.transferencia ? transferencias : real
    t.n += s.n
    const entra = tasas.aDop(s.entra, s.moneda, s.mes || '')
    if (entra === null) { sinConvertir += s.n; continue }
    t.entra = r2(t.entra + entra)
    t.sale = r2(t.sale + tasas.aDop(s.sale, s.moneda, s.mes || ''))
    if (s.moneda === 'USD') enUsd += s.n
  }
  return {
    rows: filas.map(f => vestir(f, arbol)), total: real.n + transferencias.n, limit, offset,
    totales: { entra: real.entra, sale: real.sale, neto: r2(real.entra - real.sale), transferencias, en_usd: enUsd, sin_convertir: sinConvertir },
  }
}

/** Ids de todo lo filtrado, para elegirlo de una vez. */
async function idsFiltrados(q) {
  const { args, desde } = await preparar(q)
  const filas = await db.query(`SELECT m.id ${desde} LIMIT ${LOTE_MAX + 1}`, args)
  if (filas.length > LOTE_MAX) throw new HttpError(400, `Son más de ${LOTE_MAX.toLocaleString('es-DO')}. Agrega un filtro para elegirlos por partes.`)
  return filas.map(f => f.id)
}

/** Excel ejecuta como fórmula un texto que empieza con = + - @: se le antepone un apóstrofo. */
function celdaCsv(v) {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') return String(v)
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

async function csv(q) {
  const { arbol, tasas, args, desde, orden, argsOrden } = await preparar(q)
  const filas = await db.query(`SELECT ${COLUMNAS} ${desde} ${orden} LIMIT ${CSV_MAX}`, [...args, ...argsOrden])
  const lineas = [['Fecha', 'Categoría', 'Subcategoría', 'Concepto', 'Cuenta', 'Terminal', 'Tipo', 'Monto', 'Moneda', 'Monto en RD$', 'Estado']]
  for (const f of filas) {
    const m = vestir(f, arbol)
    const dop = tasas.aDop(m.monto, m.moneda, mesDe(m.fecha || ''))
    lineas.push([m.fecha, m.categoria, m.sub_categoria, m.concepto, m.cuenta, m.terminal, m.tipo, m.monto, m.moneda, dop === null ? null : r2(dop), m.es_aviso ? 'Por confirmar' : 'Confirmado'])
  }
  return `\ufeff${lineas.map(l => l.map(celdaCsv).join(',')).join('\r\n')}\r\n`
}

async function detalle(id) {
  const aviso = id < 0
  const [m, arbol] = await Promise.all([
    db.get(aviso
      ? `SELECT m.*, m.id * -1 AS id, 1 AS es_aviso, m.estado AS aviso_estado, COALESCE(m.terminal, m.banco) AS banco, m.cuenta_id, COALESCE(c.nombre, m.terminal, m.banco) AS cuenta
           FROM tr_avisos m LEFT JOIN tr_cuentas c ON c.id = m.cuenta_id WHERE m.id = ?`
      : `SELECT m.*, bc.cuenta_id, ${SQL_CUENTA} AS cuenta FROM tr_movimientos m ${JOIN_CUENTA} WHERE m.id = ?`, [Math.abs(id)]),
    arbolCategorias(),
  ])
  if (!m) throw new HttpError(404, 'Ese movimiento no existe')
  const igual = m.concepto && mismoConcepto(m.concepto)
  const [iguales, reglas, archivo, facturas, avisoVinculado, documentos] = await Promise.all([
    igual ? db.get(`SELECT (SELECT COUNT(*) FROM tr_movimientos WHERE ${igual.sql}) + (SELECT COUNT(*) FROM tr_avisos WHERE ${igual.sql} AND ${AVISO_VIVO}) AS n`, [...igual.args, ...igual.args]) : { n: 0 },
    reglasPara(m.concepto),
    m.file_id ? db.get('SELECT id, file_name AS nombre, tipo_fuente AS fuente, ruta IS NOT NULL AS disponible FROM tr_files WHERE id = ?', [m.file_id]) : null,
    aviso ? [] : db.query(`SELECT bi.id, bi.name_snapshot AS nombre, bi.period_label AS periodo, a.allocated_amount AS monto
                             FROM tr_bill_payment_allocations a JOIN tr_bill_instances bi ON bi.id = a.bill_instance_id WHERE a.movimiento_id = ?`, [m.id]),
    aviso ? null : db.get('SELECT id, fecha, monto, moneda, delta FROM tr_avisos WHERE movimiento_id = ?', [m.id]),
    aviso ? [] : deMovimiento(m.id),
  ])
  return {
    ...vestir(m, arbol), beneficiario: m.beneficiario || null, destino: m.destino || null, origen: m.origen || null,
    iguales: Math.max(iguales.n - 1, 0),
    reglas: reglas.map(r => ({ id: r.id, pattern: r.pattern, categoria_id: r.categoria_id })),
    archivo: archivo && { ...archivo, disponible: !!archivo.disponible },
    facturas, documentos,
    aviso: avisoVinculado && { ...avisoVinculado, fecha: isoDeDmy(avisoVinculado.fecha) },
  }
}

/** Lee { categoria_id, tipo } del body; null los quita. Exige al menos uno. */
async function leerCambios(body = {}) {
  const set = {}
  if ('categoria_id' in body) {
    set.categoria_id = campo.entero(body.categoria_id, 'categoria_id', { opcional: true })
    if (set.categoria_id && !(await db.get('SELECT id FROM tr_categorias WHERE id = ?', [set.categoria_id]))) throw new HttpError(400, 'Esa categoría no existe')
  }
  if ('tipo' in body) set.tipo = campo.opcion(body.tipo, 'tipo', TIPOS, { opcional: true })
  if (!Object.keys(set).length) throw new HttpError(400, 'No hay nada que cambiar')
  return set
}

async function idsDeConcepto(concepto) {
  const { sql, args } = mismoConcepto(concepto)
  return (await db.query(`SELECT id FROM tr_movimientos WHERE ${sql} UNION ALL SELECT -id FROM tr_avisos WHERE ${sql} AND ${AVISO_VIVO}`, [...args, ...args])).map(f => f.id)
}

function leerIds(ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > LOTE_MAX) throw new HttpError(400, `Elige entre 1 y ${LOTE_MAX.toLocaleString('es-DO')} movimientos`)
  return [...new Set(ids.map(i => campo.entero(i, 'ids', { min: -Number.MAX_SAFE_INTEGER })))]
}

/**
 * Cambia categoría o tipo de varios a la vez: por `ids` (negativo = aviso) o por
 * `concepto` exacto (con sus repeticiones numeradas). `antes` agrupa los ids por el valor que tenían; mandar cada
 * grupo de vuelta a esta misma función lo deshace.
 */
async function editarLote(body = {}) {
  const set = await leerCambios(body)
  const ids = body.concepto != null ? await idsDeConcepto(campo.texto(body.concepto, 'concepto', { max: 1000 })) : leerIds(body.ids)
  const columnas = Object.keys(set)
  const antes = new Map()
  let cambiados = 0
  await db.transaction(async tx => {
    for (const [tabla, signo] of [['tr_movimientos', 1], ['tr_avisos', -1]]) {
      const lista = ids.filter(i => i * signo > 0).map(Math.abs)
      for (let i = 0; i < lista.length; i += 1000) {
        const lote = lista.slice(i, i + 1000)
        const donde = `id IN (${lote.map(() => '?').join(',')})`
        for (const { id, ...previo } of await tx.query(`SELECT id, ${columnas.join(', ')} FROM ${tabla} WHERE ${donde} FOR UPDATE`, lote)) {
          const clave = JSON.stringify(previo)
          if (!antes.has(clave)) antes.set(clave, { ...previo, ids: [] })
          antes.get(clave).ids.push(id * signo)
        }
        cambiados += (await tx.run(`UPDATE ${tabla} SET ${columnas.map(k => `${k} = ?`).join(', ')} WHERE ${donde}`, [...Object.values(set), ...lote])).affectedRows
      }
    }
  })
  return { cambiados, antes: [...antes.values()] }
}

async function editar(id, body) {
  const { cambiados } = await editarLote({ ...body, concepto: undefined, ids: [id] })
  if (!cambiados) throw new HttpError(404, 'Ese movimiento no existe')
  return detalle(id)
}

/** Borra un movimiento repetido. El aviso que lo tenía como par vuelve a quedar pendiente. */
async function borrar(id) {
  if (await db.get('SELECT id FROM tr_bill_payment_allocations WHERE movimiento_id = ? LIMIT 1', [id])) throw new HttpError(409, 'Ese movimiento está unido al pago de una factura. Borra el otro repetido o desvincúlalo en Pagos.')
  await db.transaction(async tx => {
    await tx.run("UPDATE tr_avisos SET estado = 'pendiente', movimiento_id = NULL, monto_liquidado = NULL, delta = NULL, categoria_dada = NULL, conciliado_at = NULL WHERE movimiento_id = ?", [id])
    await soltarCargos(tx, 'm.id = ?', [id])
    if (!(await tx.run('DELETE FROM tr_movimientos WHERE id = ?', [id])).affectedRows) throw new HttpError(404, 'Ese movimiento no existe')
  })
}

module.exports = { TIPOS, AVISO_VIVO, ORIGEN_AVISOS, armarFiltro, vestir, listar, idsFiltrados, csv, detalle, editar, editarLote, borrar, conDescendientes, escaparLike }
