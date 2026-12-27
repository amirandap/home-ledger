'use strict'
const { Router } = require('express')
const config = require('../lib/config')
const { HttpError } = require('../lib/http')
const { estado, sugerir } = require('../lib/ia')
const { grupos } = require('../lib/categorizar')

const router = Router()

// GET /api/ia → { disponible, modelo, lote }
router.get('/', (_req, res) => res.json(estado()))

// POST /api/ia/sugerir { comercios: [texto] } → { sugerencias: [{ comercio, categoria_id, confianza }], sin_sugerencia }
router.post('/sugerir', async (req, res) => {
  const pedidos = req.body?.comercios
  const max = config.valor('ia.lote_max')
  if (!Array.isArray(pedidos) || !pedidos.length || pedidos.length > max) throw new HttpError(400, `Elige entre 1 y ${max} comercios`)
  const elegidos = new Set(pedidos)
  const lista = (await grupos({})).grupos.filter(g => elegidos.has(g.comercio) && g.concepto)
  if (!lista.length) throw new HttpError(404, 'Esos comercios ya no están sin categoría')
  res.json(await sugerir(lista.map(g => ({ comercio: g.comercio, concepto: g.concepto, monto: g.monto.valor / g.n, moneda: g.monto.moneda }))))
})

module.exports = router
