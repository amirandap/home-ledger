'use strict'
/** Correos recibidos de n8n (Sistema → Correos). */
const router = require('express').Router()
const { campo } = require('../lib/http')
const correos = require('../lib/ingesta/correos')

router.get('/', async (req, res) => res.json(await correos.listar(req.query)))
router.get('/resumen', async (_req, res) => res.json(await correos.resumen()))
router.get('/:id', async (req, res) => res.json(await correos.detalle(campo.entero(req.params.id, 'id'))))

module.exports = router
