'use strict'
/**
 * Arma la aplicación Express. Acá solo se montan rutas y seguridad: la lógica
 * vive en lib/ y cada recurso en su archivo de routes/.
 */
const path = require('path')
const express = require('express')
const helmet = require('helmet')
const { rateLimit } = require('express-rate-limit')
const { requerirSesion } = require('./middleware/auth')
const { noEncontrado, manejarError } = require('./lib/http')

const DIST = path.join(__dirname, 'dist')

function crearApp() {
  const app = express()
  // Detrás de un proxy (TRUST_PROXY=1) req.ip es la del cliente; sin proxy, creerle
  // a X-Forwarded-For dejaría esquivar el bloqueo de intentos.
  app.set('trust proxy', Number(process.env.TRUST_PROXY) || 0)

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"], // atributos style de los gráficos
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        frameSrc: ["'self'", 'blob:'],
        frameAncestors: ["'self'"], // la app muestra sus propios PDF en un iframe
      },
    },
  }))

  // Ingesta de n8n: con llave propia, fuera del login. Va antes que el lector de
  // JSON general porque un estado de cuenta pasa de los 100 kB.
  app.use('/parsing-api', rateLimit({ windowMs: 60_000, limit: 200 }), require('./routes/ingesta'))

  // Señal de vida para el deploy: pública y sin tocar la base.
  app.get('/api/health', (_req, res) => res.json({ status: 'ok', service: 'home-ledger', ts: new Date().toISOString() }))

  // Datos financieros que cambian: nunca desde caché.
  app.use('/api', rateLimit({ windowMs: 60_000, limit: 600 }), express.json({ limit: '1mb' }), (_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })
  // Otro subdominio cuenta como "mismo sitio" para la cookie: solo se escribe desde el propio origen.
  app.use('/api', (req, res, next) => {
    const origen = req.get('sec-fetch-site')
    if (req.method === 'GET' || req.method === 'HEAD' || !origen || origen === 'same-origin' || origen === 'none') return next()
    res.status(403).json({ error: 'Petición de otro origen rechazada' })
  })
  app.use('/api/auth', require('./routes/auth'))
  app.use('/api', requerirSesion)

  app.use('/api/inicio', require('./routes/inicio'))
  app.use('/api/finanzas', require('./routes/finanzas'))
  app.use('/api/movimientos', require('./routes/movimientos'))
  app.use('/api/categorias', require('./routes/categorias'))
  app.use('/api/reglas', require('./routes/reglas'))
  app.use('/api/ia', require('./routes/ia'))
  app.use('/api/revision', require('./routes/revision'))
  app.use('/api/transferencias', require('./routes/transferencias'))
  app.use('/api/facturas', require('./routes/facturas'))
  app.use('/api/documentos', require('./routes/documentos'))
  app.use('/api/cuentas', require('./routes/cuentas'))
  app.use('/api/estados', require('./routes/estados'))
  app.use('/api/importar', require('./routes/importar'))
  app.use('/api/archivos', require('./routes/archivos'))
  app.use('/api/presupuesto', require('./routes/presupuesto'))
  app.use('/api/avisos', require('./routes/avisos'))
  app.use('/api/correos', require('./routes/correos'))
  app.use('/api/tasas', require('./routes/tasas'))
  app.use('/api/amazon', require('./routes/amazon'))
  app.use('/api/config', require('./routes/config'))
  app.use(['/api', '/parsing-api'], noEncontrado)

  if (process.env.NODE_ENV === 'production') {
    // Los assets llevan hash en el nombre y se guardan para siempre. index.html
    // se revalida: si no, el navegador sigue pidiendo el bundle anterior.
    app.use(express.static(DIST, {
      setHeaders(res, archivo) {
        res.setHeader('Cache-Control', /[/\\]assets[/\\]/.test(archivo) ? 'public, max-age=31536000, immutable' : 'no-cache')
      },
    }))
    app.get(/.*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache')
      res.sendFile(path.join(DIST, 'index.html'))
    })
  }

  app.use(manejarError)
  return app
}

module.exports = { crearApp }
