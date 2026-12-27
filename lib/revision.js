'use strict'
/**
 * Cargos que conviene mirar. Cinco reglas, con sus límites en `revision.*`:
 *
 *   duplicado      misma fecha, monto y concepto en la misma cuenta
 *   rafaga         el mismo comercio varias veces en un día
 *   atipico        muy por encima de lo normal en esa cuenta
 *   sin_categoria  gasto grande que nadie clasificó
 *   redondo        gasto grande en miles cerrados
 *
 * Las tres últimas son de un solo movimiento y cada uno sale una vez, por la
 * primera que cumpla. Los avisos cuentan (un cargo raro interesa el mismo día),
 * pero no se comparan con los movimientos: serían su propio duplicado.
 */
const db = require('../db')
const config = require('./config')
const { HttpError } = require('./http')
const { r2, cargarTasas } = require('./dinero')
const { hoy, sumarDias, sqlISO, sqlMes, mesDe, isoDeDmy } = require('./fechas')
const { JOIN_CUENTA, SQL_CUENTA } = require('./cuentas')
const { arbolCategorias } = require('./finanzas')
const { ORIGEN_AVISOS, vestir } = require('./movimientos')

const DESVIOS_ALTA = 5
const VECES_ALTA = 2 // al doble del límite, la severidad sube
const ORDEN_SEVERIDAD = { alta: 0, media: 1, baja: 2 }

// Lo ya revisado se guarda en tr_app_config: no hay columna para eso en movimientos.
const CLAVE_VISTOS = 'revision.vistos'
const VISTOS_MAX = 2000
const RE_CLAVE = /^[a-z_]+:-?\d+(-\d+)?$/

async function vistos(tx = db, bloquear = '') {
  const f = await tx.get(`SELECT valor FROM tr_app_config WHERE clave = ? ${bloquear}`, [CLAVE_VISTOS])
  return f ? JSON.parse(f.valor) : []
}

/** Marca (o desmarca) hallazgos y pares sugeridos por su clave. Los más viejos se van soltando. */
async function marcar(claves, visto) {
  if (!Array.isArray(claves) || !claves.length || claves.length > VISTOS_MAX || !claves.every(c => typeof c === 'string' && RE_CLAVE.test(c))) throw new HttpError(400, 'Elige qué marcar')
  await db.transaction(async tx => {
    const quedan = (await vistos(tx, 'FOR UPDATE')).filter(c => !claves.includes(c))
    const lista = visto ? [...quedan, ...new Set(claves)].slice(-VISTOS_MAX) : quedan
    await tx.run('INSERT INTO tr_app_config (clave, valor) VALUES (?, ?) ON DUPLICATE KEY UPDATE valor = VALUES(valor)', [CLAVE_VISTOS, JSON.stringify(lista)])
  })
}

/** Promedio y desvío de los gastos de cada cuenta, en RD$, con toda la historia. */
async function normalPorCuenta(tasas) {
  const filas = await db.query(`
    SELECT ${SQL_CUENTA} AS cuenta, COALESCE(m.moneda,'DOP') AS mon, ${sqlMes('m.fecha')} AS mes, COUNT(*) AS n, SUM(-m.monto) AS suma, SUM(m.monto * m.monto) AS cuadrados
      FROM tr_movimientos m ${JOIN_CUENTA} WHERE m.tipo = 'gasto' AND m.monto < 0 GROUP BY cuenta, mon, mes`)
  const porCuenta = new Map()
  for (const f of filas) {
    const tasa = tasas.aDop(1, f.mon, f.mes || '')
    if (tasa === null) continue
    const c = porCuenta.get(f.cuenta) || { n: 0, suma: 0, cuadrados: 0 }
    c.n += f.n
    c.suma += f.suma * tasa
    c.cuadrados += f.cuadrados * tasa * tasa
    porCuenta.set(f.cuenta, c)
  }
  for (const c of porCuenta.values()) {
    c.promedio = c.suma / c.n
    c.desvio = Math.sqrt(Math.max(c.cuadrados / c.n - c.promedio ** 2, 0))
  }
  return porCuenta
}

async function hallazgos({ incluirVistos = false } = {}) {
  const [dias, desvios, muestras, grande, veces] = ['dias', 'desvios', 'muestras_min', 'monto_grande', 'rafaga'].map(k => config.valor(`revision.${k}`))
  const desde = sumarDias(hoy(), -dias)
  const [arbol, tasas, yaVistos] = await Promise.all([arbolCategorias(), cargarTasas(), vistos()])
  const [normal, filas] = await Promise.all([
    normalPorCuenta(tasas),
    db.query(`SELECT m.*, bc.cuenta_id, ${SQL_CUENTA} AS cuenta FROM ${ORIGEN_AVISOS} m ${JOIN_CUENTA} WHERE ${sqlISO('m.fecha')} >= ? ORDER BY ${sqlISO('m.fecha')} DESC, m.id DESC`, [desde]),
  ])
  const lista = []
  // La clave lleva la cantidad: si a un grupo ya revisado se le suma otro cargo, vuelve a salir.
  const anotar = (regla, severidad, movs, extra = {}) => lista.push({ clave: `${regla}:${Math.min(...movs.map(m => m.id))}-${movs.length}`, regla, severidad, ...extra, movimientos: movs.map(m => vestir(m, arbol)) })
  const grupos = (de, clave, minimo) => [...Map.groupBy(de, m => JSON.stringify(clave(m))).values()].filter(g => g.length >= minimo)
  const gastos = filas.filter(m => m.tipo === 'gasto' && m.monto < 0)

  const repetidos = new Set()
  for (const g of grupos(filas.filter(m => m.concepto), m => [m.es_aviso, m.fecha, m.monto, m.moneda, m.concepto, m.cuenta], 2)) {
    for (const m of g) repetidos.add(m.id)
    anotar('duplicado', g.length > 2 ? 'alta' : 'media', g)
  }
  for (const g of grupos(gastos.filter(m => m.concepto), m => [m.es_aviso, m.fecha, m.concepto_norm || m.concepto], veces)) {
    if (!g.every(m => repetidos.has(m.id))) anotar('rafaga', g.length >= veces * VECES_ALTA ? 'alta' : 'baja', g)
  }
  for (const m of gastos) {
    const dop = tasas.aDop(-m.monto, m.moneda, mesDe(isoDeDmy(m.fecha)))
    if (dop === null) continue
    const n = normal.get(m.cuenta)
    const z = n && n.n >= muestras && n.desvio > 0 ? (dop - n.promedio) / n.desvio : 0
    if (z > desvios) anotar('atipico', z >= DESVIOS_ALTA ? 'alta' : 'media', [m], { promedio: r2(n.promedio), veces: r2(dop / n.promedio) })
    else if (!m.categoria_id && dop > grande) anotar('sin_categoria', dop > grande * VECES_ALTA ? 'alta' : 'media', [m])
    else if (dop > grande && m.monto % config.valor('revision.redondo') === 0) anotar('redondo', 'baja', [m])
  }
  for (const h of lista) h.visto = yaVistos.includes(h.clave)
  lista.sort((a, b) => ORDEN_SEVERIDAD[a.severidad] - ORDEN_SEVERIDAD[b.severidad] || b.movimientos[0].fecha.localeCompare(a.movimientos[0].fecha))
  return { dias, desde, revisados: lista.filter(h => h.visto).length, hallazgos: incluirVistos ? lista : lista.filter(h => !h.visto) }
}

module.exports = { hallazgos, marcar, vistos }
