'use strict'
/**
 * Tasas de cambio mensuales, RD$ por US$ (tabla tasas_cambio). Cómo se usan al
 * convertir está en lib/dinero.js; acá se consiguen y se corrigen.
 *
 * `fuente` dice de dónde salió cada una:
 *   api      promedio de los días 1, 8, 15 y 22 en currency-api
 *   bcrd     tabla REFERENCIA, para los meses que el proveedor no cubre
 *   manual   corregida a mano: traer tasas no la pisa salvo que se pida ese mes
 */
const db = require('../db')
const { HttpError } = require('./http')
const { cargarTasas } = require('./dinero')
const { hoy, mesActual, sumarMeses, rangoMeses, sqlMes } = require('./fechas')

const PROVEEDOR = 'currency-api.pages.dev'
const PRIMER_MES_PROVEEDOR = '2024-03'
const DIAS_MUESTRA = ['01', '08', '15', '22']
const MESES_A_LA_VEZ = 4

// Promedios del Banco Central (mercado cambiario, compra). Meses ya cerrados: no cambian.
const REFERENCIA = {
  '2023-01': 55.84, '2023-02': 55.89, '2023-03': 56.04, '2023-04': 56.41, '2023-05': 56.62, '2023-06': 56.84,
  '2023-07': 57.17, '2023-08': 57.13, '2023-09': 57.04, '2023-10': 57.02, '2023-11': 56.91, '2023-12': 57.08,
  '2024-01': 57.69, '2024-02': 58.04, '2024-03': 58.38, '2024-04': 58.70, '2024-05': 59.11,
}

/** Tasa de un día, o null si el proveedor no tiene ese día. Lanza si no se pudo consultar. */
async function pedirDia(dia) {
  const res = await fetch(`https://${dia}.${PROVEEDOR}/v1/currencies/usd.json`, { signal: AbortSignal.timeout(15_000) })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`${PROVEEDOR} respondió ${res.status}`)
  const dop = Number((await res.json())?.usd?.dop)
  return dop > 0 ? dop : null
}

async function pedirMes(mes) {
  const dias = mes < PRIMER_MES_PROVEEDOR ? [] : DIAS_MUESTRA.map(d => `${mes}-${d}`).filter(d => d <= hoy())
  const valores = (await Promise.all(dias.map(pedirDia))).filter(Boolean)
  if (valores.length) return { usd_dop: Number((valores.reduce((a, b) => a + b, 0) / valores.length).toFixed(4)), fuente: 'api' }
  return REFERENCIA[mes] ? { usd_dop: REFERENCIA[mes], fuente: 'bcrd' } : null
}

/** Meses que la app necesita: desde el primer movimiento hasta hoy. */
async function mesesConMovimientos() {
  const filas = await db.query(`SELECT ${sqlMes('m.fecha')} AS mes, SUM(m.moneda = 'USD') AS en_usd FROM tr_movimientos m WHERE m.fecha LIKE '__/__/____' GROUP BY mes ORDER BY mes`)
  const enUsd = new Map(filas.map(f => [f.mes, Number(f.en_usd) || 0]))
  return { meses: rangoMeses(filas[0]?.mes || mesActual(), mesActual()), enUsd }
}

/** Del más reciente al más viejo. Un mes sin tasa trae la que se está usando en su lugar. */
async function listar() {
  const [{ meses, enUsd }, filas, tasas] = await Promise.all([mesesConMovimientos(), db.query('SELECT mes, usd_dop, fuente FROM tr_tasas_cambio'), cargarTasas()])
  const guardadas = new Map(filas.map(f => [f.mes, f]))
  return {
    proveedor: PROVEEDOR,
    meses: [...new Set([...meses, ...guardadas.keys()])].sort().reverse().map(mes => {
      const g = guardadas.get(mes)
      const usada = tasas.tasa(mes)
      return { mes, usd_dop: g?.usd_dop ?? null, fuente: g?.fuente ?? null, en_usd: enUsd.get(mes) || 0, estimada: g ? null : { usd_dop: usada.valor, mes: usada.mes } }
    }),
  }
}

const GUARDAR = 'INSERT INTO tr_tasas_cambio (mes, usd_dop, fuente) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE usd_dop = VALUES(usd_dop), fuente = VALUES(fuente)'

/**
 * Trae tasas del proveedor. Sin `meses` pide los que faltan más el mes en curso y
 * el anterior, cuyo promedio todavía se mueve, y respeta los corregidos a mano.
 *
 * @returns {{ cambios: [{ mes, antes, usd_dop, fuente }], sin_datos: [mes] }}
 */
async function traer({ meses, dryRun = false } = {}) {
  const guardadas = new Map((await db.query('SELECT mes, usd_dop, fuente FROM tr_tasas_cambio')).map(f => [f.mes, f]))
  const recientes = [mesActual(), sumarMeses(mesActual(), -1)]
  const pedir = meses || (await mesesConMovimientos()).meses.filter(m => !guardadas.has(m) || (recientes.includes(m) && guardadas.get(m).fuente !== 'manual'))
  const cambios = []
  const sinDatos = []
  for (let i = 0; i < pedir.length; i += MESES_A_LA_VEZ) {
    const lote = pedir.slice(i, i + MESES_A_LA_VEZ)
    const tasas = await Promise.all(lote.map(pedirMes)).catch(e => {
      console.error('[tasas]', e.message, e.cause?.code || '')
      throw new HttpError(502, `No se pudo consultar ${PROVEEDOR}. Intenta más tarde o escribe la tasa a mano.`)
    })
    for (const [k, mes] of lote.entries()) {
      const nueva = tasas[k]
      const antes = guardadas.get(mes)
      if (!nueva) { sinDatos.push(mes); continue }
      if (antes?.usd_dop === nueva.usd_dop && antes.fuente === nueva.fuente) continue
      if (!dryRun) await db.run(GUARDAR, [mes, nueva.usd_dop, nueva.fuente])
      cambios.push({ mes, antes: antes?.usd_dop ?? null, ...nueva })
    }
  }
  return { cambios, sin_datos: sinDatos }
}

async function guardar(mes, usdDop) {
  if (mes > mesActual()) throw new HttpError(400, 'Ese mes todavía no llega')
  await db.run(GUARDAR, [mes, usdDop, 'manual'])
}

async function borrar(mes) {
  if (!(await db.run('DELETE FROM tr_tasas_cambio WHERE mes = ?', [mes])).affectedRows) throw new HttpError(404, 'Ese mes no tiene tasa')
}

module.exports = { listar, traer, guardar, borrar }
