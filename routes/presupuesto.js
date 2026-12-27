'use strict'
/** Presupuesto del mes e ingresos esperados. La lógica está en lib/presupuesto.js. */
const { Router } = require('express')
const { campo } = require('../lib/http')
const { mesActual } = require('../lib/fechas')
const p = require('../lib/presupuesto')

const router = Router()

router.get('/', async (req, res) => res.json(await p.presupuesto(campo.mes(req.query.mes, 'mes', { opcional: true }) || mesActual())))
router.put('/', async (req, res) => res.json({ guardados: await p.guardarMontos(req.body) }))
router.put('/ingresos', async (req, res) => { await p.guardarIngreso(req.body); res.json({ ok: true }) })
router.post('/copiar', async (req, res) => res.json(await p.copiar(campo.mes(req.body?.mes, 'mes'))))

module.exports = router
