'use strict'
const { Router } = require('express')
const { campo } = require('../lib/http')
const { hallazgos, marcar } = require('../lib/revision')

const router = Router()

// GET /api/revision?vistos=1 → { dias, desde, revisados, hallazgos: [{ clave, regla, severidad, visto, movimientos }] }
router.get('/', async (req, res) => res.json(await hallazgos({ incluirVistos: campo.booleano(req.query.vistos) })))

// PUT /api/revision { claves, visto }
router.put('/', async (req, res) => {
  await marcar(req.body?.claves, campo.booleano(req.body?.visto))
  res.json({ ok: true })
})

module.exports = router
