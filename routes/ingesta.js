'use strict'
/**
 * Entrada de n8n, montada en /parsing-api. CONTRATO EXTERNO: rutas, cabeceras,
 * códigos y cuerpos están en lib/ingesta/README.md y probados en test/ingesta.test.js.
 */
const express = require('express')
const { exigirLlave } = require('../lib/ingesta/llave')
const { ingerirAviso } = require('../lib/ingesta/aviso')
const { ingerirEstado } = require('../lib/ingesta/estado')

const router = express.Router()
const json = express.json({ limit: '2mb' }) // un estado de cuenta entero pasa de 100 kB
const responder = ingerir => async (req, res) => {
  const r = await ingerir(req.body)
  res.status(r.duplicate ? 200 : 201).json(r)
}

router.get('/health', (_req, res) => res.json({ status: 'ok', service: process.env.INGEST_SERVICE_NAME || 'home-ledger-ingest', version: '1.0.0', mode: 'embedded' }))
router.post('/email/ingest', exigirLlave, json, responder(ingerirAviso))
router.post('/email/ingest-statement', exigirLlave, json, responder(ingerirEstado))

const DEL_JSON = { 'entity.too.large': 'El cuerpo pasa de 2 MB', 'entity.parse.failed': 'El cuerpo no es JSON válido' }

// n8n espera { ok: false, error } también en los fallos.
// Express reconoce al manejador por sus 4 argumentos
router.use((err, req, res, _next) => {
  const status = err.status || 500
  if (status >= 500) console.error(`[ingesta ${req.path}]`, err)
  res.status(status).json({ ok: false, error: status >= 500 ? 'Error interno' : DEL_JSON[err.type] || err.message })
})

module.exports = router
