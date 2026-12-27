'use strict'
/**
 * Llave de la ingesta. /parsing-api no pasa por el login, así que falla cerrado:
 * sin INGEST_API_KEY responde 503 en vez de dejar entrar.
 */
const crypto = require('crypto')

const sha = v => crypto.createHash('sha256').update(String(v)).digest()

function exigirLlave(req, res, next) {
  const esperada = process.env.INGEST_API_KEY
  if (!esperada) {
    console.error('[ingesta] rechazada: falta INGEST_API_KEY')
    return res.status(503).json({ ok: false, error: 'Ingesta deshabilitada: falta INGEST_API_KEY en el servidor' })
  }
  const recibida = req.get('x-api-key') || (req.get('authorization') || '').replace(/^Bearer\s+/i, '')
  if (!recibida || !crypto.timingSafeEqual(sha(recibida), sha(esperada))) {
    return res.status(401).json({ ok: false, error: 'API key inválida o ausente' })
  }
  next()
}

module.exports = { exigirLlave }
