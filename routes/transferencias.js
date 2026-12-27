'use strict'
const { Router } = require('express')
const { campo } = require('../lib/http')
const { listar, unir, separar } = require('../lib/transferencias')

const router = Router()

// GET /api/transferencias?desde=AAAA-MM&hasta=AAAA-MM → { desde, hasta, sugeridas, sin_pareja, unidas }
router.get('/', async (req, res) => res.json(await listar(req.query)))

// POST /api/transferencias { pares: [{ origen_id, destino_id }] } → { unidas: [id], antes: [{ tipo, ids }] }
router.post('/', async (req, res) => res.status(201).json(await unir(req.body?.pares)))

router.delete('/:id', async (req, res) => {
  await separar(campo.entero(req.params.id, 'id'))
  res.json({ ok: true })
})

module.exports = router
