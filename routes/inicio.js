'use strict'
const { Router } = require('express')
const { campo } = require('../lib/http')
const { inicio } = require('../lib/inicio')
const { getReceivables } = require('../lib/odoo')

const router = Router()

// GET /api/inicio?dias=30 — todo lo de la pantalla principal, menos los cobros.
router.get('/', async (req, res) => {
  res.json(await inicio({ dias: campo.entero(req.query.dias, 'dias', { min: 7, max: 120, opcional: true }) }))
})

// GET /api/inicio/cobros?refrescar=1 — facturas por cobrar en Odoo. Va aparte
// porque depende de un servicio externo: si tarda o falla, Inicio carga igual.
router.get('/cobros', async (req, res) => {
  res.json(await getReceivables({ force: campo.booleano(req.query.refrescar) }))
})

module.exports = router
