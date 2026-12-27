'use strict'
/**
 * Fechas de la app, en un solo lugar.
 *
 * Formatos que conviven en la base (todo es VARCHAR):
 *   movimientos.fecha / avisos.fecha        DD/MM/YYYY
 *   files.*, bill_instances.*, cuentas.*    YYYY-MM-DD
 *   mes_estado, tasas_cambio.mes, budgets   YYYY-MM
 *
 * Adentro de la app se trabaja SIEMPRE en ISO. "Hoy" es el día en la zona
 * horaria configurada (general.zona_horaria), no el del servidor ni UTC: con
 * toISOString() el día cambiaba a las 8 p.m. en Santo Domingo.
 */
const config = require('./config')

const RE_ISO = /^\d{4}-\d{2}-\d{2}$/
const RE_MES = /^\d{4}-(0[1-9]|1[0-2])$/
const RE_DMY = /^(\d{2})\/(\d{2})\/(\d{4})$/

const esISO = v => typeof v === 'string' && RE_ISO.test(v) && utc(v).toISOString().slice(0, 10) === v
const esMes = v => typeof v === 'string' && RE_MES.test(v)

function utc(iso) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

function hoy(ahora = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: config.valor('general.zona_horaria') }).format(ahora)
}
const mesDe = iso => iso.slice(0, 7)
const mesActual = () => mesDe(hoy())

function sumarDias(iso, n) {
  const d = utc(iso)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const diasEntre = (desde, hasta) => Math.round((utc(hasta) - utc(desde)) / 86400000)

function sumarMeses(mes, n) {
  const [y, m] = mes.split('-').map(Number)
  const i = y * 12 + (m - 1) + n
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}
function ultimoDia(mes) {
  const [y, m] = mes.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}
/** Día `dia` del mes, recortado al último día si el mes es más corto. */
const diaDelMes = (mes, dia) => `${mes}-${String(Math.min(dia, ultimoDia(mes))).padStart(2, '0')}`

/** Lista de meses entre dos YYYY-MM, inclusive. */
function rangoMeses(desde, hasta) {
  const out = []
  for (let m = desde; m <= hasta && out.length < 600; m = sumarMeses(m, 1)) out.push(m)
  return out
}

function isoDeDmy(v) {
  const m = RE_DMY.exec(v || '')
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null
}
function dmyDeIso(v) {
  return esISO(v) ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}` : null
}
function mdyDeIso(v) {
  return esISO(v) ? `${v.slice(5, 7)}/${v.slice(8, 10)}/${v.slice(0, 4)}` : null
}

/** Expresiones SQL para columnas DD/MM/YYYY. `||` concatena (PIPES_AS_CONCAT, ver db.js). */
const sqlISO = (col = 'm.fecha') => `(substr(${col},7,4)||'-'||substr(${col},4,2)||'-'||substr(${col},1,2))`
const sqlMes = (col = 'm.fecha') => `(substr(${col},7,4)||'-'||substr(${col},4,2))`

module.exports = {
  esISO, esMes, hoy, mesActual, mesDe, sumarDias, diasEntre, sumarMeses, ultimoDia, diaDelMes, rangoMeses,
  isoDeDmy, dmyDeIso, mdyDeIso, sqlISO, sqlMes,
}
