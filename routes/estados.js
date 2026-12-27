'use strict'
const { Router } = require('express')
const { campo } = require('../lib/http')
const estados = require('../lib/estados')

const router = Router()

// GET /api/estados?hasta=2026-12&meses=12 — matriz cuenta × mes: lo que hay, lo que falta y lo que no ha llegado.
router.get('/', async (req, res) => {
  res.json(await estados.cobertura({
    hasta: campo.mes(req.query.hasta, 'hasta', { opcional: true }) || undefined,
    meses: campo.entero(req.query.meses, 'meses', { max: 36, opcional: true }) || undefined,
  }))
})

// GET /api/estados/:id
router.get('/:id', async (req, res) => {
  res.json(await estados.detalle(campo.entero(req.params.id, 'estado')))
})

// PUT /api/estados/:id — solo cambia los campos que vienen; null los vacía.
router.put('/:id', async (req, res) => {
  const b = req.body || {}
  const fecha = nombre => v => campo.fecha(v, nombre, { opcional: true })
  const monto = nombre => v => campo.numero(v, nombre, { opcional: true })
  const lectores = {
    terminal: v => campo.texto(v, 'terminal', { max: 100 }),
    desde: fecha('desde'), hasta: fecha('hasta'), corte: fecha('el corte'), vence: fecha('el vencimiento'),
    balance_dop: monto('el balance en RD$'), balance_usd: monto('el balance en US$'), minimo_dop: monto('el pago mínimo en RD$'), minimo_usd: monto('el pago mínimo en US$'),
  }
  const cambios = Object.fromEntries(Object.keys(lectores).filter(k => b[k] !== undefined).map(k => [k, lectores[k](b[k])]))
  res.json(await estados.editar(campo.entero(req.params.id, 'estado'), cambios))
})

// DELETE /api/estados/:id?movimientos=1 — con 1 borra también sus movimientos.
router.delete('/:id', async (req, res) => {
  res.json(await estados.eliminar(campo.entero(req.params.id, 'estado'), { movimientos: campo.booleano(req.query.movimientos) }))
})

module.exports = router
