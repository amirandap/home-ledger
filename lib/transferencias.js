'use strict'
/**
 * Dinero que se mueve entre cuentas propias: sale de una y entra en otra. Unir
 * los dos lados los deja como tipo 'transferencia', fuera de ingresos y gastos.
 *
 * Se busca pareja entre lo que salió de una cuenta de banco y lo que entró en
 * otra cuenta. Si ninguno de los dos está marcado como transferencia el monto
 * tiene que ser idéntico; si ya lo está uno, o cambia la moneda, se acepta la
 * diferencia de `transferencias.tolerancia_pct` (comisión o tasa).
 */
const db = require('../db')
const config = require('./config')
const { HttpError, campo } = require('./http')
const { r2, cargarTasas } = require('./dinero')
const { mesActual, mesDe, sumarMeses, sumarDias, diaDelMes, diasEntre, isoDeDmy, sqlISO } = require('./fechas')
const { JOIN_CUENTA, SQL_CUENTA } = require('./cuentas')
const { arbolCategorias } = require('./finanzas')
const { vestir } = require('./movimientos')
const { vistos } = require('./revision')

const MESES_DEF = 6
const LOTE_MAX = 500
const CENTAVOS = 0.02
const tipoDe = destino => (destino.cuenta_tipo === 'tarjeta' ? 'pago-tarjeta' : 'interna')
const COLUMNAS = `m.*, bc.cuenta_id, cta.tipo AS cuenta_tipo, ${SQL_CUENTA} AS cuenta`

/** Diferencia en la moneda del origen, o null si no pueden ser pareja. */
function diferencia(origen, destino, { tasas, tolerancia }) {
  if (origen.cuenta === destino.cuenta) return null
  const sale = -origen.monto
  if (origen.moneda === destino.moneda) {
    const d = r2(destino.monto - sale)
    const marcada = origen.tipo === 'transferencia' || destino.tipo === 'transferencia'
    return Math.abs(d) <= (marcada ? Math.max(sale * tolerancia, CENTAVOS) : CENTAVOS) ? d : null
  }
  if (origen.tipo !== 'transferencia' && destino.tipo !== 'transferencia') return null
  const a = tasas.aDop(sale, origen.moneda, mesDe(origen.iso))
  const b = tasas.aDop(destino.monto, destino.moneda, mesDe(destino.iso))
  return a !== null && b !== null && Math.abs(a - b) <= a * tolerancia ? r2(((b - a) / a) * sale) : null
}

/**
 * Mejores parejas primero (menor diferencia, luego menos días): así una pareja
 * exacta no se la lleva otra parecida. `filas` viene ordenada por fecha.
 */
function emparejar(filas, reglas) {
  for (const f of filas) f.dia = diasEntre('1970-01-01', f.iso)
  const salidas = filas.filter(m => m.monto < 0 && m.cuenta_tipo !== 'tarjeta')
  const entradas = filas.filter(m => m.monto > 0 && m.tipo !== 'nomina')
  const posibles = []
  let inicio = 0
  for (const origen of salidas) {
    while (inicio < entradas.length && entradas[inicio].dia > origen.dia + reglas.ventana) inicio++
    for (let i = inicio; i < entradas.length && entradas[i].dia >= origen.dia - reglas.ventana; i++) {
      const destino = entradas[i]
      const dias = Math.abs(origen.dia - destino.dia)
      const dif = diferencia(origen, destino, reglas)
      if (dif !== null) posibles.push({ origen, destino, dias, diferencia: dif })
    }
  }
  posibles.sort((a, b) => Math.abs(a.diferencia / a.origen.monto) - Math.abs(b.diferencia / b.origen.monto) || a.dias - b.dias)
  const usados = new Set()
  return posibles.filter(({ origen, destino }) => {
    if (usados.has(origen.id) || usados.has(destino.id)) return false
    usados.add(origen.id).add(destino.id)
    return true
  })
}

async function listar({ desde: desdeMes, hasta: hastaMes } = {}) {
  const desde = `${campo.mes(desdeMes, 'desde', { opcional: true }) || sumarMeses(mesActual(), 1 - MESES_DEF)}-01`
  const hasta = diaDelMes(campo.mes(hastaMes, 'hasta', { opcional: true }) || mesActual(), 31)
  const ventana = config.valor('transferencias.ventana_dias')
  const [arbol, tasas, descartadas] = await Promise.all([arbolCategorias(), cargarTasas(), vistos()])
  const [filas, unidas] = await Promise.all([
    // Con la ventana a los lados: la pareja de algo del día 1 puede ser del mes anterior.
    db.query(`SELECT ${COLUMNAS} FROM tr_movimientos m ${JOIN_CUENTA}
       WHERE ${sqlISO('m.fecha')} BETWEEN ? AND ?
         AND NOT EXISTS (SELECT 1 FROM tr_transferencias t WHERE t.mov_origen_id = m.id) AND NOT EXISTS (SELECT 1 FROM tr_transferencias t WHERE t.mov_destino_id = m.id)
         AND NOT EXISTS (SELECT 1 FROM tr_amazon_matches x WHERE x.movimiento_id = m.id)
       ORDER BY ${sqlISO('m.fecha')} DESC, m.id DESC`, [sumarDias(desde, -ventana), sumarDias(hasta, ventana)]),
    db.query(`SELECT t.id, t.tipo, t.mov_origen_id, t.mov_destino_id FROM tr_transferencias t JOIN tr_movimientos m ON m.id = t.mov_origen_id
       WHERE ${sqlISO('m.fecha')} BETWEEN ? AND ? ORDER BY ${sqlISO('m.fecha')} DESC, t.id DESC`, [desde, hasta]),
  ])
  for (const f of filas) f.iso = isoDeDmy(f.fecha)
  const enPeriodo = m => m.iso >= desde && m.iso <= hasta
  const pares = emparejar(filas, { tasas, tolerancia: config.valor('transferencias.tolerancia_pct'), ventana })
    .map(p => ({ ...p, clave: `par:${p.origen.id}-${p.destino.id}` }))
    .filter(p => (enPeriodo(p.origen) || enPeriodo(p.destino)) && !descartadas.includes(p.clave))
  const conPareja = new Set(pares.flatMap(p => [p.origen.id, p.destino.id]))
  const lados = new Map()
  const ids = unidas.flatMap(u => [u.mov_origen_id, u.mov_destino_id])
  for (let i = 0; i < ids.length; i += 1000) {
    const lote = ids.slice(i, i + 1000)
    for (const m of await db.query(`SELECT ${COLUMNAS} FROM tr_movimientos m ${JOIN_CUENTA} WHERE m.id IN (${lote.map(() => '?').join(',')})`, lote)) lados.set(m.id, vestir(m, arbol))
  }
  return {
    desde: mesDe(desde), hasta: mesDe(hasta),
    sugeridas: pares.sort((a, b) => b.origen.iso.localeCompare(a.origen.iso)).map(p => ({ clave: p.clave, tipo: tipoDe(p.destino), dias: p.dias, diferencia: p.diferencia, origen: vestir(p.origen, arbol), destino: vestir(p.destino, arbol) })),
    sin_pareja: filas.filter(m => m.tipo === 'transferencia' && enPeriodo(m) && !conPareja.has(m.id)).map(m => vestir(m, arbol)),
    unidas: unidas.map(u => ({ id: u.id, tipo: u.tipo, origen: lados.get(u.mov_origen_id), destino: lados.get(u.mov_destino_id) })),
  }
}

/** Une pares [{ origen_id, destino_id }]. `antes` trae el tipo que tenía cada lado, para deshacer. */
async function unir(pares) {
  if (!Array.isArray(pares) || !pares.length || pares.length > LOTE_MAX) throw new HttpError(400, `Elige entre 1 y ${LOTE_MAX} pares`)
  const lista = pares.map(p => [campo.entero(p?.origen_id, 'origen_id'), campo.entero(p?.destino_id, 'destino_id')])
  const ids = lista.flat()
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'Un movimiento solo puede tener una pareja')
  const marcas = ids.map(() => '?').join(',')
  return db.transaction(async tx => {
    const filas = new Map((await tx.query(`SELECT ${COLUMNAS} FROM tr_movimientos m ${JOIN_CUENTA} WHERE m.id IN (${marcas}) FOR UPDATE`, ids)).map(m => [m.id, m]))
    if (filas.size !== ids.length) throw new HttpError(404, 'Uno de los movimientos ya no existe')
    if (await tx.get(`SELECT id FROM tr_transferencias WHERE mov_origen_id IN (${marcas}) OR mov_destino_id IN (${marcas}) LIMIT 1`, [...ids, ...ids])) throw new HttpError(409, 'Uno de los movimientos ya tiene pareja')
    const nuevas = []
    for (const [o, d] of lista) {
      const origen = filas.get(o)
      const destino = filas.get(d)
      if (!(origen.monto < 0 && destino.monto > 0)) throw new HttpError(400, 'El origen tiene que ser una salida y el destino una entrada')
      if (origen.cuenta === destino.cuenta) throw new HttpError(400, 'Los dos movimientos son de la misma cuenta')
      nuevas.push((await tx.run('INSERT INTO tr_transferencias (mov_origen_id, mov_destino_id, tipo) VALUES (?, ?, ?)', [o, d, tipoDe(destino)])).insertId)
    }
    await tx.run(`UPDATE tr_movimientos SET tipo = 'transferencia' WHERE id IN (${marcas})`, ids)
    return { unidas: nuevas, antes: [...Map.groupBy([...filas.values()], m => m.tipo || null)].map(([tipo, ms]) => ({ tipo, ids: ms.map(m => m.id) })) }
  })
}

/** Separa un par. Los dos siguen siendo transferencias, ahora sin pareja. */
async function separar(id) {
  if (!(await db.run('DELETE FROM tr_transferencias WHERE id = ?', [id])).affectedRows) throw new HttpError(404, 'Ese par no existe')
}

module.exports = { listar, unir, separar, emparejar }
