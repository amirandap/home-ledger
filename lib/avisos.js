'use strict'
/**
 * Conciliación de avisos (correos del banco, en el momento) contra movimientos
 * (líneas del estado de cuenta).
 *
 * Nada se borra: el aviso queda vinculado al movimiento que lo liquidó, con la
 * diferencia de monto si la hubo (propina, conversión de moneda) o marcado sin
 * liquidar si nunca apareció.
 */
const db = require('../db')
const config = require('./config')
const { HttpError, campo } = require('./http')
const { isoDeDmy, hoy, sumarDias, diasEntre, sqlISO } = require('./fechas')
const { mismaCuenta, bancoCompatible, JOIN_CUENTA, SQL_CUENTA } = require('./cuentas')
const { normalizarConcepto } = require('./reglas')

const ESTADOS = ['pendiente', 'conciliado', 'divergente', 'sin_liquidar', 'descartado']

// Al borrar un movimiento la FK deja el aviso sin vínculo pero con su estado
// viejo: ni cuenta como gasto ni se vuelve a conciliar. Para todo efecto está
// pendiente; reabrirHuerfanos() lo deja escrito.
const HUERFANO = "movimiento_id IS NULL AND estado IN ('conciliado','divergente')"
const SQL_ESTADO = `CASE WHEN a.movimiento_id IS NULL AND a.estado IN ('conciliado','divergente') THEN 'pendiente' ELSE a.estado END`
const LIBRE = `NOT EXISTS (SELECT 1 FROM tr_avisos v WHERE v.movimiento_id = m.id)`
// Los artículos de Amazon son detalle, no líneas de un estado de cuenta.
const DE_ESTADO = `COALESCE(m.banco,'') <> 'Amazon'`

const signos = lista => lista.map(() => '?').join(',')

/** El porcentaje cubre propina y cambio de moneda; el piso, solo centavos. */
function toleranciaMonto(monto) {
  return Math.max(Math.abs(monto) * config.valor('conciliacion.delta_pct'), config.valor('conciliacion.delta_min'))
}

/**
 * ¿Aviso y movimiento son de la misma cuenta? Con las dos cuentas resueltas se
 * compara eso. Si no, por los últimos 4 dígitos: `banco` no sirve porque en
 * `movimientos` es el terminal y en `avisos` el nombre del banco.
 */
function mismaTarjeta(a, m) {
  if (a.cuenta_id != null && m.cuenta_id != null) return a.cuenta_id === m.cuenta_id
  return (mismaCuenta(a.tarjeta_cuenta, m.banco) || mismaCuenta(a.tarjeta_cuenta, m.tarjeta_cuenta)) && bancoCompatible(a.banco, m.banco)
}

const nombreComercio = c => (normalizarConcepto(c) || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]+/g, ' ').trim()

/** ¿El mismo comercio? El correo y el estado lo escriben distinto: basta con cómo empieza. null si falta un nombre. */
function mismoComercio(a, b) {
  const [x, y] = [nombreComercio(a), nombreComercio(b)]
  if (!x || !y) return null
  return x.split(' ')[0] === y.split(' ')[0] || x.replace(/ /g, '').slice(0, 5) === y.replace(/ /g, '').slice(0, 5)
}

/**
 * Empareja reservando primero lo seguro: montos exactos del mismo comercio,
 * después exactos, y al final con tolerancia. En una sola pasada un aviso de
 * 1260.50 se quedaba con el cargo de 1050, que era el par exacto de otro.
 * Con otro monto Y otro comercio no hay nada que los una: eso se une a mano.
 * Función pura: no toca la base.
 */
function emparejar(avisos, movimientos, { ventanaDias, tolerancia = toleranciaMonto } = {}) {
  const usados = new Set()
  const pares = []
  const libres = movimientos.map(m => ({ ...m, iso: isoDeDmy(m.fecha) })).filter(m => m.iso)
  let pendientes = avisos.map(a => ({ ...a, iso: isoDeDmy(a.fecha) }))
  const sinFecha = pendientes.filter(a => !a.iso).length
  pendientes = pendientes.filter(a => a.iso)

  for (const pasada of ['mismo comercio', 'exacto', 'aproximado']) {
    // Todos los pares posibles y primero el más parecido: aviso por aviso, el que
    // llegó antes se quedaba con el cargo que le tocaba mejor a otro.
    const posibles = []
    for (const a of pendientes) {
      const tol = pasada === 'aproximado' ? tolerancia(a.monto) : 0.01
      for (const m of libres) {
        if (usados.has(m.id) || !mismaTarjeta(a, m)) continue
        if ((a.moneda || 'DOP') !== (m.moneda || 'DOP') || Math.sign(m.monto) !== Math.sign(a.monto)) continue
        const delta = Math.abs(m.monto - a.monto)
        const dias = Math.abs(diasEntre(a.iso, m.iso))
        if (delta > tol || dias > ventanaDias) continue
        const mismo = mismoComercio(a.concepto, m.concepto)
        if ((pasada === 'mismo comercio' && !mismo) || (pasada === 'aproximado' && mismo === false)) continue
        posibles.push({ a, m, otro: mismo ? 0 : 1, delta: pasada === 'aproximado' ? delta : 0, dias })
      }
    }
    posibles.sort((x, y) => x.otro - y.otro || x.delta - y.delta || x.dias - y.dias)
    const unidos = new Set()
    for (const { a, m } of posibles) {
      if (unidos.has(a) || usados.has(m.id)) continue
      unidos.add(a)
      usados.add(m.id)
      pares.push({ aviso: a, movimiento: m })
    }
    pendientes = pendientes.filter(a => !unidos.has(a))
  }
  return { pares, sinCandidato: pendientes.length + sinFecha }
}

const estadoPorDelta = delta => (Math.abs(delta) < 0.01 ? 'conciliado' : 'divergente')

/** Escribe el vínculo. Si el movimiento no tiene categoría, hereda la del aviso, y `categoria_dada` lo recuerda para poder quitársela al separarlos. */
async function escribirVinculo(tx, { avisoId, movimientoId, monto, delta }) {
  await tx.run('UPDATE tr_avisos SET estado = ?, movimiento_id = ?, monto_liquidado = ?, delta = ?, conciliado_at = NOW() WHERE id = ?', [estadoPorDelta(delta), movimientoId, monto, delta, avisoId])
  await tx.run('UPDATE tr_email_messages SET movimiento_id = ? WHERE aviso_id = ?', [movimientoId, avisoId])
  await tx.run(`UPDATE tr_movimientos m JOIN tr_avisos a ON a.id = ? SET a.categoria_dada = a.categoria_id, m.categoria_id = a.categoria_id
                 WHERE m.id = ? AND m.categoria_id IS NULL AND COALESCE(m.tipo,'') <> 'transferencia'`, [avisoId, movimientoId])
}

/** Avisos cuyo movimiento se borró: vuelven a pendiente. Llamarla después de borrar movimientos. */
async function reabrirHuerfanos(tx = db) {
  return (await tx.run(`UPDATE tr_avisos SET estado = 'pendiente', monto_liquidado = NULL, delta = NULL, categoria_dada = NULL, conciliado_at = NULL WHERE ${HUERFANO}`)).affectedRows
}

/**
 * @param {object} [o]
 * @param {number} [o.archivoId]  limitar a los movimientos de un estado importado (files.id)
 * @param {boolean} [o.dryRun]    simular sin escribir
 */
async function conciliarAvisos({ archivoId, dryRun = false } = {}) {
  if (!dryRun) await reabrirHuerfanos()
  const avisos = await db.query(`
    SELECT a.id, a.fecha, a.monto, a.moneda, a.banco, a.tarjeta_cuenta, a.cuenta_id, a.concepto, COALESCE(c.nombre, a.terminal, a.banco) AS cuenta
      FROM tr_avisos a LEFT JOIN tr_cuentas c ON c.id = a.cuenta_id WHERE ${SQL_ESTADO} IN ('pendiente','sin_liquidar') ORDER BY a.id`)
  if (!avisos.length) return { conciliados: 0, divergentes: 0, sinCandidato: 0, detalle: [] }

  const ventanaDias = config.valor('conciliacion.ventana_dias')
  const desde = sumarDias(avisos.map(a => isoDeDmy(a.fecha)).filter(Boolean).sort()[0] || hoy(), -ventanaDias)
  const movimientos = await db.query(`
    SELECT m.id, m.fecha, m.monto, m.moneda, m.banco, m.tarjeta_cuenta, m.concepto, bc.cuenta_id
      FROM tr_movimientos m LEFT JOIN tr_banco_cuenta bc ON bc.banco = m.banco
     WHERE ${sqlISO('m.fecha')} >= ? ${archivoId ? 'AND m.file_id = ?' : ''} AND ${DE_ESTADO} AND ${LIBRE}
     ORDER BY m.id DESC`, archivoId ? [desde, archivoId] : [desde])

  const { pares, sinCandidato } = emparejar(avisos, movimientos, { ventanaDias })
  const detalle = pares.map(({ aviso, movimiento }) => {
    const delta = Number((movimiento.monto - aviso.monto).toFixed(2))
    return {
      aviso_id: aviso.id, movimiento_id: movimiento.id, estado: estadoPorDelta(delta), delta, moneda: aviso.moneda || 'DOP', cuenta: aviso.cuenta,
      concepto: aviso.concepto, monto: aviso.monto, fecha: aviso.iso,
      cargo: { concepto: movimiento.concepto, monto: movimiento.monto, fecha: movimiento.iso },
    }
  })

  if (!dryRun && detalle.length) {
    await db.transaction(async tx => {
      for (const d of detalle) await escribirVinculo(tx, { avisoId: d.aviso_id, movimientoId: d.movimiento_id, monto: d.cargo.monto, delta: d.delta })
    })
  }
  return {
    conciliados: detalle.filter(d => d.estado === 'conciliado').length,
    divergentes: detalle.filter(d => d.estado === 'divergente').length,
    sinCandidato, detalle,
  }
}

const limiteLiquidar = (dias = config.valor('conciliacion.sin_liquidar_dias')) => sumarDias(hoy(), -dias)

/** Da por caídos los avisos que llevan demasiado tiempo sin aparecer en un estado, menos los de `excepto`. */
async function marcarSinLiquidar({ dias, dryRun = false, excepto = [] } = {}) {
  const where = `(estado = 'pendiente' OR (${HUERFANO})) AND ${sqlISO('fecha')} < ? ${excepto.length ? `AND id NOT IN (${signos(excepto)})` : ''}`
  const args = [limiteLiquidar(dias), ...excepto]
  if (dryRun) return (await db.get(`SELECT COUNT(*) AS n FROM tr_avisos WHERE ${where}`, args)).n
  await reabrirHuerfanos()
  return (await db.run(`UPDATE tr_avisos SET estado = 'sin_liquidar' WHERE ${where}`, args)).affectedRows
}

// ── Lectura ─────────────────────────────────────────────────────────────────

function vestir(a) {
  return {
    id: a.id, fecha: isoDeDmy(a.fecha), concepto: a.concepto, monto: a.monto, moneda: a.moneda || 'DOP', estado: a.estado_real,
    cuenta_id: a.cuenta_id ?? null, cuenta: a.cuenta, terminal: a.terminal || a.tarjeta_cuenta || null, recibido: a.created_at,
    cargo: a.movimiento_id ? { id: a.movimiento_id, fecha: isoDeDmy(a.mov_fecha), concepto: a.mov_concepto, monto: a.monto_liquidado ?? a.mov_monto } : null,
    delta: a.movimiento_id ? a.delta : null,
  }
}

const SELECT = `
  SELECT a.*, ${SQL_ESTADO} AS estado_real, COALESCE(c.nombre, a.terminal, a.banco) AS cuenta,
         m.fecha AS mov_fecha, m.concepto AS mov_concepto, m.monto AS mov_monto
    FROM tr_avisos a LEFT JOIN tr_movimientos m ON m.id = a.movimiento_id LEFT JOIN tr_cuentas c ON c.id = a.cuenta_id`

async function listar(q) {
  const estados = campo.texto(q.estado, 'estado', { opcional: true })?.split(',').map(e => campo.opcion(e, 'estado', ESTADOS)) || ESTADOS
  const limit = campo.entero(q.limit, 'limit', { max: 500, opcional: true }) || 100
  const offset = campo.entero(q.offset, 'offset', { min: 0, opcional: true }) || 0
  const donde = `WHERE ${SQL_ESTADO} IN (${signos(estados)})`
  const [filas, total] = await Promise.all([
    db.query(`${SELECT} ${donde} ORDER BY ${sqlISO('a.fecha')} DESC, a.id DESC LIMIT ${limit} OFFSET ${offset}`, estados),
    db.get(`SELECT COUNT(*) AS n FROM tr_avisos a ${donde}`, estados),
  ])
  return { rows: filas.map(vestir), total: total.n, limit, offset }
}

/** Cuántos hay en cada estado y cuánto suman, sin mezclar monedas. */
async function resumen() {
  const filas = await db.query(`
    SELECT ${SQL_ESTADO} AS estado, COUNT(*) AS n,
           SUM(CASE WHEN COALESCE(a.moneda,'DOP') = 'DOP' THEN ABS(a.monto) ELSE 0 END) AS dop,
           SUM(CASE WHEN a.moneda = 'USD' THEN ABS(a.monto) ELSE 0 END) AS usd
      FROM tr_avisos a GROUP BY 1`)
  const out = Object.fromEntries(ESTADOS.map(e => [e, { n: 0, dop: 0, usd: 0 }]))
  for (const { estado, ...f } of filas) out[estado] = f
  return { ...out, por_decidir: out.divergente.n + out.sin_liquidar.n }
}

async function buscar(id, tx = db) {
  const a = await tx.get(`${SELECT} WHERE a.id = ?`, [id])
  if (!a) throw new HttpError(404, 'Ese aviso no existe')
  return a
}

/**
 * Movimientos que podrían ser el cargo de un aviso, los de monto más parecido
 * primero. Sin `q` busca en su misma cuenta y cerca de su fecha; con `q`, en todo.
 */
async function candidatos(id, q) {
  const a = await buscar(id)
  const iso = isoDeDmy(a.fecha)
  const donde = [`COALESCE(m.moneda,'DOP') = ?`, 'SIGN(m.monto) = SIGN(?)', DE_ESTADO, LIBRE]
  const args = [a.moneda || 'DOP', a.monto]
  if (q) {
    const monto = Number(q.replace(/[,$\s]|RD|US/gi, ''))
    donde.push('(m.concepto LIKE ? OR ABS(ABS(m.monto) - ?) < 0.005)')
    args.push(`%${q.replace(/[\\%_]/g, c => `\\${c}`)}%`, Number.isFinite(monto) ? Math.abs(monto) : -1)
  } else {
    if (iso) {
      donde.push(`${sqlISO('m.fecha')} BETWEEN ? AND ?`)
      args.push(sumarDias(iso, -config.valor('conciliacion.ventana_dias')), sumarDias(iso, config.valor('conciliacion.sin_liquidar_dias')))
    }
    if (a.cuenta_id) { donde.push('bc.cuenta_id = ?'); args.push(a.cuenta_id) }
  }
  const filas = await db.query(`
    SELECT m.id, m.fecha, m.concepto, m.monto, m.moneda, m.banco, m.tarjeta_cuenta, bc.cuenta_id, ${SQL_CUENTA} AS cuenta
      FROM tr_movimientos m ${JOIN_CUENTA} WHERE ${donde.join(' AND ')}
     ORDER BY ABS(ABS(m.monto) - ABS(?)), ABS(DATEDIFF(${sqlISO('m.fecha')}, ?)) LIMIT 200`, [...args, a.monto, iso])
  return filas.filter(m => q || mismaTarjeta(a, m)).slice(0, 20).map(m => ({
    id: m.id, fecha: isoDeDmy(m.fecha), concepto: m.concepto, monto: m.monto, moneda: m.moneda || 'DOP', cuenta: m.cuenta, delta: Number((m.monto - a.monto).toFixed(2)),
  }))
}

// ── Decisiones a mano ───────────────────────────────────────────────────────

/** Une un aviso con el movimiento que lo cobró. */
async function vincular(id, movimientoId) {
  await db.transaction(async tx => {
    const a = await buscar(id, tx)
    if (a.movimiento_id) throw new HttpError(409, 'Ese aviso ya está unido a un cargo. Sepáralo primero.')
    const m = await tx.get('SELECT id, monto, moneda FROM tr_movimientos WHERE id = ? FOR UPDATE', [movimientoId])
    if (!m) throw new HttpError(404, 'Ese movimiento no existe')
    if (await tx.get('SELECT id FROM tr_avisos WHERE movimiento_id = ? FOR UPDATE', [m.id])) throw new HttpError(409, 'Ese movimiento ya está unido a otro aviso')
    if ((m.moneda || 'DOP') !== (a.moneda || 'DOP')) throw new HttpError(400, 'El aviso y el movimiento están en monedas distintas')
    if (Math.sign(m.monto) !== Math.sign(a.monto)) throw new HttpError(400, 'Uno es una entrada y el otro una salida')
    await escribirVinculo(tx, { avisoId: a.id, movimientoId: m.id, monto: m.monto, delta: Number((m.monto - a.monto).toFixed(2)) })
  })
  return vestir(await buscar(id))
}

const ACCIONES = {
  aceptar: "SET estado = 'conciliado' WHERE estado = 'divergente' AND movimiento_id IS NOT NULL",
  revisar: "SET estado = 'divergente' WHERE estado = 'conciliado' AND movimiento_id IS NOT NULL AND ABS(delta) >= 0.01",
  descartar: `SET estado = 'descartado' WHERE (estado IN ('pendiente','sin_liquidar') OR (${HUERFANO}))`,
  reabrir: `SET estado = CASE WHEN ${sqlISO('fecha')} < ? THEN 'sin_liquidar' ELSE 'pendiente' END, movimiento_id = NULL, monto_liquidado = NULL, delta = NULL, categoria_dada = NULL, conciliado_at = NULL WHERE 1 = 1`,
}

/**
 * Cambia varios avisos. Cada acción tiene su contraria: aceptar ↔ revisar,
 * descartar o unir ↔ reabrir.
 */
async function cambiar(ids, accion) {
  if (!ids.length) throw new HttpError(400, 'Elige al menos un aviso')
  const args = accion === 'reabrir' ? [limiteLiquidar()] : []
  const n = await db.transaction(async tx => {
    // El cargo devuelve la categoría que heredó, salvo que ya tenga otra.
    if (accion === 'reabrir') await tx.run(`UPDATE tr_movimientos m JOIN tr_avisos a ON a.movimiento_id = m.id SET m.categoria_id = NULL WHERE a.id IN (${signos(ids)}) AND m.categoria_id = a.categoria_dada`, ids)
    const { affectedRows } = await tx.run(`UPDATE tr_avisos ${ACCIONES[accion]} AND id IN (${signos(ids)})`, [...args, ...ids])
    if (accion === 'reabrir') await tx.run(`UPDATE tr_email_messages SET movimiento_id = NULL WHERE aviso_id IN (${signos(ids)})`, ids)
    return affectedRows
  })
  if (!n) throw new HttpError(409, 'Esos avisos ya cambiaron de estado. Recarga la página.')
  return n
}

module.exports = {
  ESTADOS, ACCIONES: Object.keys(ACCIONES), conciliarAvisos, marcarSinLiquidar, reabrirHuerfanos, emparejar, toleranciaMonto,
  listar, resumen, candidatos, vincular, cambiar,
}
