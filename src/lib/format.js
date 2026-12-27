/** Formato de montos y fechas. La app trabaja en ISO (AAAA-MM-DD) y muestra en español. */
const LOCALE = 'es-DO'
const nf = dec => new Intl.NumberFormat(LOCALE, { minimumFractionDigits: dec, maximumFractionDigits: dec })
const NF = { 0: nf(0), 1: nf(1), 2: nf(2) }
const SIMBOLO = { DOP: 'RD$', USD: 'US$', EUR: '€' }
const MENOS = '\u2212'

export const simbolo = moneda => SIMBOLO[moneda || 'DOP'] || `${moneda} `

/** 1234.5 → '1,234.50' con signo menos tipográfico. */
export function numero(v, dec = 0) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '—'
  const n = Number(v)
  return `${n < 0 && Math.abs(n) >= 0.5 / 10 ** dec ? MENOS : ''}${NF[dec].format(Math.abs(n))}`
}

/** money(-1234.5) → '−RD$1,235'; money(15.99, 'USD', 2) → 'US$15.99'. */
export function money(v, moneda = 'DOP', dec = 0) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '—'
  const t = numero(Math.abs(v), dec)
  return `${Number(v) < 0 && t !== NF[dec].format(0) ? MENOS : ''}${simbolo(moneda)}${t}`
}

/** Para ejes y rótulos: 189332 → 'RD$189 mil'; 1500 → 'RD$1.5 mil'; 1250000 → 'RD$1.3 M'. */
export function moneyShort(v, moneda = 'DOP') {
  const a = Math.abs(v)
  const s = v < 0 ? MENOS : ''
  if (a >= 1e6) return `${s}${simbolo(moneda)}${NF[a % 1e6 === 0 ? 0 : 1].format(a / 1e6)} M`
  if (a >= 1000) return `${s}${simbolo(moneda)}${NF[a < 10_000 && Math.round(a / 100) % 10 ? 1 : 0].format(a / 1000)} mil`
  return `${s}${simbolo(moneda)}${NF[0].format(a)}`
}

/** Junta un saldo en dos monedas sin sumarlas: 'RD$1,200 + US$35'. */
export function bimoneda({ dop, usd }, dec = 0) {
  const partes = []
  if (dop || !usd) partes.push(money(dop || 0, 'DOP', dec))
  if (usd) partes.push(money(usd, 'USD', 2))
  return partes.join(' + ')
}

export const pct = (v, dec = 0) => (v === null || v === undefined ? '—' : `${numero(v, dec)}%`)
export const plural = (n, uno, varios) => `${numero(n)} ${n === 1 ? uno : varios}`

const fmt = o => new Intl.DateTimeFormat(LOCALE, { timeZone: 'UTC', ...o })
const F = {
  semana: fmt({ weekday: 'short' }), semanaLarga: fmt({ weekday: 'long' }), mes: fmt({ month: 'short' }), mesLargo: fmt({ month: 'long' }),
}
const utc = iso => new Date(`${iso.length === 7 ? `${iso}-01` : iso.slice(0, 10)}T00:00:00Z`)
const limpio = s => s.replace('.', '').replace('sept', 'sep')

/** 14 ene — sin año, para períodos cortos donde el año se sobreentiende. */
export const fechaCorta = f => (f ? `${Number(String(f).slice(8, 10))} ${mesCorto(f)}` : '—')

/** '2026-12-28' → '28 dic' (con año si no es `anio`). */
export function fecha(iso, { anio = String(new Date().getFullYear()) } = {}) {
  if (!iso) return '—'
  const d = utc(iso)
  const base = `${d.getUTCDate()} ${limpio(F.mes.format(d))}`
  return iso.slice(0, 4) === anio ? base : `${base} ${iso.slice(0, 4)}`
}
/** 'lun 28 dic' */
export const fechaDia = iso => (iso ? `${limpio(F.semana.format(utc(iso)))} ${utc(iso).getUTCDate()} ${limpio(F.mes.format(utc(iso)))}` : '—')
/** 'lunes 28 de diciembre' */
export const fechaLarga = iso => (iso ? `${F.semanaLarga.format(utc(iso))} ${utc(iso).getUTCDate()} de ${F.mesLargo.format(utc(iso))}` : '—')
export const diaSemana = iso => limpio(F.semana.format(utc(iso)))
export const diaNumero = iso => utc(iso).getUTCDate()
export const mesCorto = iso => limpio(F.mes.format(utc(iso)))
/** '2026-12' → 'diciembre' o 'diciembre 2025' si se pide el año. */
export function mesLargo(mes, conAnio = false) {
  if (!mes) return '—'
  const n = F.mesLargo.format(utc(mes))
  return conAnio ? `${n} ${mes.slice(0, 4)}` : n
}
export const mayuscula = s => (s ? s[0].toUpperCase() + s.slice(1) : '')

/** 0 → 'hoy', 1 → 'mañana', -3 → 'hace 3 días', 5 → 'en 5 días' */
export function enDias(n) {
  if (n === null || n === undefined) return ''
  if (n === 0) return 'hoy'
  if (n === 1) return 'mañana'
  if (n === -1) return 'ayer'
  return n < 0 ? `hace ${-n} días` : `en ${n} días`
}
/** Fecha y hora UTC de la base ('2026-12-26 15:04:00') → 'hace 3 h'. */
export function haceCuanto(valor) {
  if (!valor) return '—'
  const min = Math.round((Date.now() - new Date(`${String(valor).replace(' ', 'T').slice(0, 19)}Z`)) / 60000)
  if (min < 1) return 'ahora mismo'
  if (min < 60) return `hace ${min} min`
  if (min < 48 * 60) return `hace ${Math.round(min / 60)} h`
  return `hace ${Math.round(min / 1440)} días`
}

export function sumarMeses(mes, n) {
  const [y, m] = mes.split('-').map(Number)
  const i = y * 12 + m - 1 + n
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}
/** Mes actual en la zona del navegador. Para cálculos de dinero manda el servidor. */
export const mesHoy = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }

export const TIPOS = { gasto: 'Gasto', ingreso: 'Ingreso', nomina: 'Nómina', transferencia: 'Transferencia' }
