'use strict'
const { Router } = require('express')
const { rateLimit } = require('express-rate-limit')
const auth = require('../middleware/auth')

const router = Router()

const limite = rateLimit({
  windowMs: 5 * 60_000, limit: 10, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Demasiados intentos. Espera unos minutos.' },
})

router.post('/login', limite, async (req, res) => {
  const minutos = auth.minutosBloqueado(req.ip)
  if (minutos) return res.status(429).json({ error: `Demasiados intentos fallidos. Prueba en ${minutos} min.` })
  const { username, password } = req.body || {}
  const { usuario, clave } = auth.credenciales()
  const ok = auth.configurada() && typeof username === 'string' && typeof password === 'string' &&
    [auth.iguales(username, usuario), auth.iguales(password, clave)].every(Boolean)
  if (!ok) {
    auth.anotarFallo(req.ip)
    await new Promise(r => setTimeout(r, 300))
    return res.status(401).json({ error: 'Usuario o contraseña incorrectos' })
  }
  auth.olvidarFallos(req.ip)
  auth.abrirSesion(res)
  res.json({ ok: true, username: usuario })
})

router.post('/logout', (req, res) => {
  auth.cerrarSesion(req, res)
  res.json({ ok: true })
})

router.get('/me', (req, res) => {
  const authenticated = auth.abierta() || auth.tokenValido(auth.leerToken(req))
  res.json({ authenticated, username: authenticated ? auth.credenciales().usuario || null : null, configurada: auth.configurada() || auth.abierta() })
})

module.exports = router
