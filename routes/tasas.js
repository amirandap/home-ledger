'use strict'
/** Tasas de cambio por mes (lib/tasas.js). */
const { Router } = require('express')
const { HttpError, campo } = require('../lib/http')
const tasas = require('../lib/tasas')

const router = Router()

// GET /api/tasas → { proveedor, meses: [{ mes, usd_dop, fuente, en_usd, estimada: { usd_dop, mes } | null }] }
router.get('/', async (_req, res) => res.json(await tasas.listar()))

// POST /api/tasas/traer { meses? } → { cambios: [{ mes, antes, usd_dop, fuente }], sin_datos: [mes] }
router.post('/traer', async (req, res) => {
  const meses = req.body?.meses
  if (meses !== undefined && (!Array.isArray(meses) || !meses.length || meses.length > 60)) throw new HttpError(400, 'meses debe ser una lista de 1 a 60 meses')
  res.json(await tasas.traer({ meses: meses?.map(m => campo.mes(m, 'meses')) }))
})

// PUT /api/tasas/:mes { usd_dop } — corregir a mano
router.put('/:mes', async (req, res) => {
  const mes = campo.mes(req.params.mes, 'mes')
  const usdDop = campo.numero(req.body?.usd_dop, 'la tasa', { min: 1, max: 1000 })
  await tasas.guardar(mes, usdDop)
  res.json({ mes, usd_dop: usdDop, fuente: 'manual' })
})

router.delete('/:mes', async (req, res) => {
  await tasas.borrar(campo.mes(req.params.mes, 'mes'))
  res.json({ ok: true })
})

module.exports = router
