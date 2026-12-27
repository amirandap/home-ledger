'use strict'
/** Configuración editable (lib/config.js). Nunca incluye secretos. */
const { Router } = require('express')
const { HttpError } = require('../lib/http')
const config = require('../lib/config')

const router = Router()

// Servicios externos que dependen de una llave del entorno. Hacia afuera solo sale sí o no.
const INTEGRACIONES = [
  { nombre: 'Ingesta de correos', para: 'Recibir avisos y estados desde n8n.', variables: ['INGEST_API_KEY'] },
  { nombre: 'Lector de estados', para: 'Leer los PDF y CSV que subes.', variables: ['FILE_PARSING_SERVICE_URL'] },
  { nombre: 'Categorización con IA', para: 'Sugerir categorías con Claude.', variables: ['ANTHROPIC_API_KEY'] },
  { nombre: 'Odoo', para: 'Mostrar las facturas por cobrar en Inicio.', variables: ['ODOO_URL', 'ODOO_DB', 'ODOO_USERNAME', 'ODOO_API_KEY'] },
]

// GET /api/config → { valores: [{ clave, grupo, nombre, ayuda, tipo, min, max, entero, valor, por_defecto, modificado, … }], integraciones: [{ nombre, para, configurada }] }
router.get('/', async (_req, res) => {
  await config.cargar()
  res.json({ ...config.listar(), integraciones: INTEGRACIONES.map(({ variables, ...i }) => ({ ...i, configurada: variables.every(v => !!process.env[v]) })) })
})

// PUT /api/config/:clave { valor }
router.put('/:clave', async (req, res) => {
  if (!req.body || !('valor' in req.body)) throw new HttpError(400, 'Falta valor')
  res.json({ clave: req.params.clave, valor: await config.guardar(req.params.clave, req.body.valor) })
})

// DELETE /api/config/:clave — vuelve al valor por defecto
router.delete('/:clave', async (req, res) => res.json({ clave: req.params.clave, valor: await config.restaurar(req.params.clave) }))

module.exports = router
