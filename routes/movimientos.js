'use strict'
const { Router } = require('express')
const { campo } = require('../lib/http')
const { hoy } = require('../lib/fechas')
const mov = require('../lib/movimientos')
const categorizar = require('../lib/categorizar')

const router = Router()
const leerId = v => campo.entero(v, 'id', { min: -Number.MAX_SAFE_INTEGER })

// GET /api/movimientos — filtros en lib/movimientos.js
router.get('/', async (req, res) => res.json(await mov.listar(req.query)))

// PUT /api/movimientos { ids | concepto, categoria_id?, tipo? } → { cambiados, antes }
router.put('/', async (req, res) => res.json(await mov.editarLote(req.body)))

// GET /api/movimientos/pendientes → { sin_categoria, sin_tipo }
router.get('/pendientes', async (_req, res) => res.json(await categorizar.pendientes()))

// GET /api/movimientos/ids — todos los ids de lo filtrado
router.get('/ids', async (req, res) => res.json({ ids: await mov.idsFiltrados(req.query) }))

router.get('/csv', async (req, res) => {
  const texto = await mov.csv(req.query)
  res.type('text/csv').attachment(`movimientos-${hoy()}.csv`).send(texto)
})

// Lo que no tiene categoría, por comercio. PUT { grupos: [{ comercio, categoria_id, regla? }] } → { cambiados, ids, reglas }
router.get('/grupos', async (req, res) => res.json(await categorizar.grupos(req.query)))
router.put('/grupos', async (req, res) => res.json(await categorizar.asignar(req.body?.grupos)))

router.get('/:id', async (req, res) => res.json(await mov.detalle(leerId(req.params.id))))
router.put('/:id', async (req, res) => res.json(await mov.editar(leerId(req.params.id), req.body)))
router.delete('/:id', async (req, res) => {
  await mov.borrar(campo.entero(req.params.id, 'id'))
  res.json({ ok: true })
})

module.exports = router
