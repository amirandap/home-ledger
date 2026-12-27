'use strict'
require('./apoyo/base-falsa')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { crearTasas, r2, pct } = require('../lib/dinero')
const { proyectar } = require('../lib/inicio')

test('la tasa del mes; si falta, la más cercana marcada como estimada; si no hay, la de respaldo', () => {
  const t = crearTasas([{ mes: '2026-03', usd_dop: '58.5' }, { mes: '2026-10', usd_dop: 61 }])
  assert.deepEqual(t.tasa('2026-03'), { valor: 58.5, mes: '2026-03', estimada: false })
  assert.deepEqual(t.tasa('2026-04'), { valor: 58.5, mes: '2026-03', estimada: true })
  assert.equal(t.tasa('2027-06').valor, 61)
  assert.equal(t.tasa('2025-12').valor, 58.5)
  assert.deepEqual(crearTasas([]).tasa('2026-01'), { valor: 59.5, mes: null, estimada: true })
})

test('una moneda que no se sabe convertir da null, no se suma como pesos', () => {
  const t = crearTasas([{ mes: '2026-03', usd_dop: 60 }])
  assert.deepEqual([t.aDop(10, 'USD', '2026-03'), t.aDop(10, 'DOP', '2026-03'), t.aDop(10, null, '2026-03'), t.aDop(10, 'EUR', '2026-03')], [600, 10, 10, null])
})

test('redondeo a centavos y porcentajes', () => {
  assert.deepEqual([r2(1.005), r2(0.1 + 0.2), r2('3.456')], [1.01, 0.3, 3.46])
  assert.deepEqual([pct(1, 3), pct(1, 0)], [33.3, null])
})

const item = (vence, dop, x = {}) => ({ id: 1, nombre: 'Luz', vence, estado: 'pendiente', dop: { saldo: dop }, usd: { saldo: 0 }, ...x })
const correr = (efectivo, items, x) => proyectar({ efectivo: { DOP: 0, USD: 0, ...efectivo }, items, tasaUsd: 60, fechaHoy: '2026-12-26', dias: 10, ...x })

test('proyección: lo vencido sale hoy y el mínimo dice cuándo no alcanza', () => {
  const p = correr({ DOP: 1000 }, [item('2026-12-01', 300), item('2026-12-30', 900, { nombre: 'Agua' })])
  assert.deepEqual([p.dias[0].saldo, p.minimo, p.alcanza, p.faltante, p.descubierto.nombre], [700, { saldo: -200, fecha: '2026-12-30' }, false, 200, 'Agua'])
  assert.equal(p.dias.length, 11)
})

test('proyección: un cobro del mismo día alcanza para pagar', () => {
  assert.equal(correr({ DOP: 100 }, [item('2026-12-28', 500), item('2026-12-28', 600, { sentido: 'entra' })]).descubierto, null)
})

test('proyección: un pago en US$ usa primero los dólares y el resto a la tasa', () => {
  const p = correr({ DOP: 1000, USD: 6 }, [item('2026-12-28', 0, { usd: { saldo: 10 } })])
  assert.deepEqual([p.final.usd, p.final.saldo], [0, 760])
})

test('proyección: lo que se debita solo y ya pasó no se resta; el colchón cuenta', () => {
  assert.equal(correr({ DOP: 1000 }, [item('2026-12-20', 900, { estado: 'por_confirmar' })]).final.saldo, 1000)
  assert.deepEqual([correr({ DOP: 1000 }, [item('2026-12-28', 300)], { colchon: 800 }).alcanza, correr({ DOP: 1000 }, [item('2026-12-28', 300)], { colchon: 800 }).faltante], [false, 100])
})

test('proyección: un débito posterior a lo último que se conoce del banco sí se resta', () => {
  assert.equal(correr({ DOP: 1000 }, [item('2026-12-24', 900, { estado: 'por_confirmar', falta_en_saldo: true })]).final.saldo, 100)
})
