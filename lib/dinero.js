'use strict'
/**
 * Conversión US$ → RD$ y redondeo. Una sola regla para toda la app:
 *
 *   1. la tasa registrada de ese mes (tabla tasas_cambio);
 *   2. si falta, la del mes registrado más cercano, marcada `estimada`;
 *   3. si no hay ninguna, `moneda.usd_dop_respaldo`, también `estimada`.
 *
 * Otras monedas no se convierten: devuelven null y se reportan aparte. Nunca se
 * suman montos de monedas distintas sin pasar por acá.
 */
const db = require('../db')
const config = require('./config')

const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100
const pct = (parte, total) => (total > 0 ? Math.round((parte / total) * 1000) / 10 : null)

function indiceMes(mes) {
  const [y, m] = mes.split('-').map(Number)
  return y * 12 + m
}

function crearTasas(filas) {
  const porMes = new Map(filas.map(f => [f.mes, Number(f.usd_dop)]))
  const meses = [...porMes.keys()].sort()
  const cache = new Map()

  function tasa(mes) {
    if (porMes.has(mes)) return { valor: porMes.get(mes), mes, estimada: false }
    if (cache.has(mes)) return cache.get(mes)
    let r = { valor: config.valor('moneda.usd_dop_respaldo'), mes: null, estimada: true }
    if (meses.length) {
      const i = indiceMes(mes)
      const cerca = meses.reduce((a, b) => (Math.abs(indiceMes(b) - i) < Math.abs(indiceMes(a) - i) ? b : a))
      r = { valor: porMes.get(cerca), mes: cerca, estimada: true }
    }
    cache.set(mes, r)
    return r
  }

  /** Monto en RD$, o null si la moneda no se sabe convertir. */
  function aDop(monto, moneda, mes) {
    const mon = moneda || 'DOP'
    if (mon === 'DOP') return Number(monto) || 0
    if (mon === 'USD') return (Number(monto) || 0) * tasa(mes).valor
    return null
  }

  return { tasa, aDop, meses }
}

async function cargarTasas() {
  return crearTasas(await db.query('SELECT mes, usd_dop FROM tr_tasas_cambio'))
}

module.exports = { r2, pct, crearTasas, cargarTasas }
