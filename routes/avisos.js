'use strict'
/** Avisos del banco y su conciliación contra el estado de cuenta (lib/avisos.js). */
const { Router } = require('express')
const { campo } = require('../lib/http')
const avisos = require('../lib/avisos')

const router = Router()

// GET /api/avisos?estado=divergente,sin_liquidar&limit=&offset= → { rows, total, limit, offset }
router.get('/', async (req, res) => res.json(await avisos.listar(req.query)))

// GET /api/avisos/resumen → { pendiente: { n, dop, usd }, …, por_decidir }
router.get('/resumen', async (_req, res) => res.json(await avisos.resumen()))

// POST /api/avisos/conciliar?simular=1 → { conciliados, divergentes, sinCandidato, sin_liquidar, detalle }
router.post('/conciliar', async (req, res) => {
  const dryRun = campo.booleano(req.query.simular)
  const r = await avisos.conciliarAvisos({ dryRun })
  res.json({ ...r, sin_liquidar: await avisos.marcarSinLiquidar({ dryRun, excepto: r.detalle.map(d => d.aviso_id) }) })
})

// PUT /api/avisos { ids, accion: aceptar | revisar | descartar | reabrir }
router.put('/', async (req, res) => {
  const { ids, accion } = req.body || {}
  res.json({ cambiados: await avisos.cambiar(campo.ids(ids, 'ids'), campo.opcion(accion, 'accion', avisos.ACCIONES)) })
})

// GET /api/avisos/:id/candidatos?q= — movimientos que podrían ser su cargo
router.get('/:id/candidatos', async (req, res) => {
  res.json(await avisos.candidatos(campo.entero(req.params.id, 'id'), campo.texto(req.query.q, 'q', { max: 120, opcional: true })))
})

// PUT /api/avisos/:id { movimiento_id } — unir a mano
router.put('/:id', async (req, res) => {
  res.json(await avisos.vincular(campo.entero(req.params.id, 'id'), campo.entero(req.body?.movimiento_id, 'movimiento_id')))
})

module.exports = router
