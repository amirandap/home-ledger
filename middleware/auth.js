'use strict'
/**
 * Sesión de un solo usuario y freno a intentos de entrada.
 *
 * Entorno: APP_USERNAME, APP_PASSWORD, APP_SESSION_SECRET, APP_SESSION_TTL_H (24).
 *
 * La sesión es un token firmado (vencimiento + HMAC), sin estado en el servidor:
 * un deploy no cierra la sesión. La llave mezcla el secreto con las credenciales,
 * así que cambiar la contraseña invalida las sesiones abiertas.
 *
 * Sin credenciales configuradas la API queda CERRADA (503). Solo se abre con
 * NODE_ENV=development o test.
 */
const crypto = require('crypto')

const COOKIE = 'session'
const SECRETO = () => process.env.APP_SESSION_SECRET || secretoTemporal
const secretoTemporal = crypto.randomBytes(32).toString('hex')
const ttlMs = () => (Number(process.env.APP_SESSION_TTL_H) || 24) * 3600_000

const credenciales = () => ({ usuario: process.env.APP_USERNAME || '', clave: process.env.APP_PASSWORD || '' })
const configurada = () => { const c = credenciales(); return !!(c.usuario && c.clave) }
const abierta = () => !configurada() && ['development', 'test'].includes(process.env.NODE_ENV)

function avisarConfiguracion() {
  if (!configurada()) console.warn(`[auth] Faltan APP_USERNAME / APP_PASSWORD: la API queda ${abierta() ? 'ABIERTA (desarrollo)' : 'cerrada'}`)
  if (configurada() && credenciales().clave.length < 12) console.warn('[auth] APP_PASSWORD es corta: usa al menos 12 caracteres')
  if (!process.env.APP_SESSION_SECRET) console.warn('[auth] Falta APP_SESSION_SECRET: las sesiones se cierran en cada reinicio')
}

const hmac = (llave, texto) => crypto.createHmac('sha256', llave).update(texto).digest()
const llave = () => { const c = credenciales(); return hmac(SECRETO(), `${c.usuario}\0${c.clave}`) }
const iguales = (a, b) => crypto.timingSafeEqual(hmac(secretoTemporal, String(a)), hmac(secretoTemporal, String(b)))

// Tokens cerrados con "salir" antes de vencer.
const revocados = new Map()

function crearToken(ahora = Date.now()) {
  const cuerpo = `${ahora + ttlMs()}.${crypto.randomBytes(12).toString('base64url')}`
  return `${cuerpo}.${hmac(llave(), cuerpo).toString('base64url')}`
}

function tokenValido(token, ahora = Date.now()) {
  if (typeof token !== 'string' || !configurada()) return false
  const i = token.lastIndexOf('.')
  if (i < 1) return false
  const cuerpo = token.slice(0, i)
  const vence = Number(cuerpo.split('.')[0])
  if (!(vence > ahora) || revocados.has(token)) return false
  const esperada = hmac(llave(), cuerpo)
  const firma = Buffer.from(token.slice(i + 1), 'base64url')
  return firma.length === esperada.length && crypto.timingSafeEqual(firma, esperada)
}

function revocar(token) {
  const ahora = Date.now()
  for (const [t, vence] of revocados) if (vence < ahora) revocados.delete(t)
  if (tokenValido(token)) revocados.set(token, Number(token.split('.')[0]))
}

function leerToken(req) {
  for (const p of (req.headers.cookie || '').split(';')) {
    const i = p.indexOf('=')
    if (i > 0 && p.slice(0, i).trim() === COOKIE) return p.slice(i + 1).trim()
  }
  return null
}

function ponerCookie(res, valor, segundos) {
  const segura = process.env.NODE_ENV === 'production' ? ' Secure;' : ''
  res.setHeader('Set-Cookie', `${COOKIE}=${valor}; HttpOnly;${segura} SameSite=Strict; Max-Age=${segundos}; Path=/`)
}
const abrirSesion = res => ponerCookie(res, crearToken(), ttlMs() / 1000)
const cerrarSesion = (req, res) => { const t = leerToken(req); if (t) revocar(t); ponerCookie(res, '', 0) }

// ── Intentos fallidos: 5 en 15 minutos por IP → 15 minutos de espera ──────────
// Se usa req.ip (respeta `trust proxy`). Leer X-Forwarded-For a mano dejaba
// saltarse el bloqueo mandando una IP distinta en cada intento.
const MAX = 5
const VENTANA_MS = 15 * 60_000
const intentos = new Map()

function minutosBloqueado(ip, ahora = Date.now()) {
  const e = intentos.get(ip)
  if (!e || ahora - e.desde > VENTANA_MS) { intentos.delete(ip); return 0 }
  return e.n >= MAX ? Math.ceil((e.desde + VENTANA_MS - ahora) / 60_000) : 0
}
function anotarFallo(ip, ahora = Date.now()) {
  const e = intentos.get(ip)
  if (!e || ahora - e.desde > VENTANA_MS) { intentos.set(ip, { n: 1, desde: ahora }); return }
  if (++e.n === MAX) e.desde = ahora
}
const olvidarFallos = ip => intentos.delete(ip)

function requerirSesion(req, res, next) {
  if (abierta() || tokenValido(leerToken(req))) return next()
  if (!configurada()) return res.status(503).json({ error: 'Faltan APP_USERNAME y APP_PASSWORD en el servidor' })
  res.status(401).json({ error: 'Inicia sesión para continuar' })
}

module.exports = {
  credenciales, configurada, abierta, avisarConfiguracion, iguales,
  crearToken, tokenValido, revocar, leerToken, abrirSesion, cerrarSesion,
  minutosBloqueado, anotarFallo, olvidarFallos, requerirSesion,
}
