'use strict'
require('./apoyo/base-falsa')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { emparejar, toleranciaMonto } = require('../lib/avisos')

const aviso = (id, monto, x) => ({ id, monto, fecha: '10/12/2026', concepto: 'RESTAURANTE', moneda: 'DOP', banco: 'Scotiabank', tarjeta_cuenta: '2001', cuenta_id: null, ...x })
const cargo = (id, monto, x) => ({ id, monto, fecha: '11/12/2026', concepto: 'RESTAURANTE SD', moneda: 'DOP', banco: 'VISA-2001', tarjeta_cuenta: '50000005', cuenta_id: null, ...x })
const pares = (avisos, cargos, o = { ventanaDias: 7 }) => emparejar(avisos, cargos, o).pares.map(p => [p.aviso.id, p.movimiento.id])

test('`banco` es el nombre en el aviso y el terminal en el cargo: se compara por cuenta o por los últimos 4', () => {
  assert.deepEqual(pares([aviso(1, -500)], [cargo(9, -500)]), [[1, 9]])
  assert.deepEqual(pares([aviso(1, -500)], [cargo(9, -500, { banco: 'VISA-7777', tarjeta_cuenta: '7777' })]), [])
  assert.deepEqual(pares([aviso(1, -500, { cuenta_id: 5, tarjeta_cuenta: '1111' })], [cargo(9, -500, { cuenta_id: 5 })]), [[1, 9]], 'misma cuenta con otro plástico')
  assert.deepEqual(pares([aviso(1, -500, { cuenta_id: 5 })], [cargo(9, -500, { cuenta_id: 6 })]), [])
})

test('los montos exactos se reservan antes que los aproximados', () => {
  assert.deepEqual(pares([aviso(1, -1260.50), aviso(2, -1050)], [cargo(9, -1050)]), [[2, 9]])
  assert.deepEqual(pares([aviso(1, -1260.50), aviso(2, -1050)], [cargo(9, -1050), cargo(8, -1300)]).sort(), [[1, 8], [2, 9]])
})

test('la tolerancia es un porcentaje con un piso de centavos', () => {
  assert.deepEqual([toleranciaMonto(-1000), toleranciaMonto(-4)], [250, 5])
  assert.deepEqual(pares([aviso(1, -25)], [cargo(9, -200)]), [])
  assert.deepEqual(pares([aviso(1, -1000)], [cargo(9, -1180)]), [[1, 9]], 'propina')
})

test('no une otra moneda, otro signo ni fechas fuera de la ventana', () => {
  for (const x of [{ moneda: 'USD' }, { monto: 500 }, { fecha: '25/12/2026' }, { fecha: null }]) assert.deepEqual(pares([aviso(1, -500)], [cargo(9, -500, x)]), [], JSON.stringify(x))
})

test('un cargo se usa una sola vez', () => {
  const r = emparejar([aviso(1, -500), aviso(2, -500)], [cargo(9, -500)], { ventanaDias: 7 })
  assert.deepEqual([r.pares.length, r.sinCandidato], [1, 1])
})

test('un cargo va con el aviso más parecido, no con el que llegó antes', () => {
  assert.deepEqual(pares([aviso(1, -1000), aviso(2, -1100)], [cargo(9, -1095)]), [[2, 9]])
})
