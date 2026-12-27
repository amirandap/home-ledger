'use strict'
require('./apoyo/base-falsa')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { nombreBanco, prepararFila, separarNuevas } = require('../lib/ingesta/preparar')

const VIAJE = 'UBER *TRIP HELP.UBER.COM'
const linea = (concepto, monto, x) => prepararFila({ fecha: '10/12/2026', concepto, monto, ...x })
/** Importa las líneas sobre lo ya guardado y devuelve lo que se agregó. */
const importar = (base, filas) => {
  const { nuevas, repetidas } = separarNuevas(filas, base)
  base.push(...nuevas)
  return { nuevas: nuevas.map(f => f.concepto), repetidas: repetidas.length }
}

test('sin tipo decide el signo, y una línea sin fecha o monto no entra', () => {
  assert.deepEqual([linea('A', -5).tipo, linea('A', 5).tipo, linea('A', 5, { tipo: 'transferencia' }).tipo, linea('A', -5, { tipo: 'raro' }).tipo], ['gasto', 'ingreso', 'transferencia', 'gasto'])
  assert.equal(linea('A', '-1,250.50').monto, -1250.5)
  for (const mala of [{ monto: null }, { monto: '' }, { monto: 'x' }, { monto: NaN }, { fecha: null }, { fecha: '31/02/2026' }]) assert.equal(linea('A', -5, mala), null, JSON.stringify(mala))
})

test('un envío desde el celular sale aunque el CSV lo traiga en positivo', () => {
  const f = linea('MB a PERSONA EJEMPLO', 900, { tipo: 'ingreso' })
  assert.deepEqual([f.monto, f.tipo], [-900, 'gasto'])
  assert.equal(linea('LMB ABONO', 900).monto, 900)
})

test('el comercio común va en concepto_norm; el concepto queda como lo escribió el banco', () => {
  assert.deepEqual([linea(VIAJE, -1).concepto, linea(VIAJE, -1).concepto_norm], [VIAJE, 'UBER'])
  assert.equal(linea('UBER EATS PEDIDO', -1).concepto_norm, 'UBER EATS')
  assert.equal(linea('CLINICA LAUBERTO', -1).concepto_norm, 'CLINICA LAUBERTO')
})

test('el nombre del banco se reconoce como venga escrito', () => {
  assert.deepEqual(['popular', 'Banco Popular', 'BPD', 'scotia', 'Banco Nuevo'].map(nombreBanco), ['Banco Popular Dominicano', 'Banco Popular Dominicano', 'Banco Popular Dominicano', 'Scotiabank', 'Banco Nuevo'])
})

test('tres viajes iguales son tres cargos, y reimportar no agrega nada', () => {
  const base = []
  const archivo = () => [linea(VIAJE, -250), linea('COLMADO', -90), linea(VIAJE, -250), linea(VIAJE, -250)]
  assert.deepEqual(importar(base, archivo()), { nuevas: [VIAJE, 'COLMADO', `${VIAJE} (2)`, `${VIAJE} (3)`], repetidas: 0 })
  assert.deepEqual(importar(base, archivo()), { nuevas: [], repetidas: 4 })
  assert.deepEqual(importar(base, [...archivo(), linea(VIAJE, -250)]).nuevas, [`${VIAJE} (4)`])
})

test('dos viajes distintos por el mismo monto conservan su texto', () => {
  assert.deepEqual(importar([], [linea('UBER *TRIP A', -250), linea('UBER *TRIP B', -250)]).nuevas, ['UBER *TRIP A', 'UBER *TRIP B'])
})

test('sobre una fila vieja guardada como «Uber» solo se agregan los que faltaban', () => {
  const base = [{ fecha: '10/12/2026', concepto: 'Uber', monto: -250, moneda: 'DOP' }]
  assert.deepEqual(importar(base, [linea(VIAJE, -250), linea(VIAJE, -250)]), { nuevas: [VIAJE], repetidas: 1 })
  assert.deepEqual(importar(base, [linea(VIAJE, -250), linea(VIAJE, -250)]).nuevas, [])
})

test('otra moneda no es el mismo cargo', () => {
  assert.deepEqual(importar([{ fecha: '10/12/2026', concepto: 'APP', monto: -5, moneda: 'DOP' }], [linea('APP', -5, { moneda: 'USD' })]).nuevas, ['APP (2)'])
})

test('con un concepto larguísimo el número sigue cabiendo en el índice único', () => {
  const { nuevas } = separarNuevas([linea('X'.repeat(300), -1), linea('X'.repeat(300), -1)], [])
  assert.notEqual(nuevas[0].concepto.slice(0, 120), nuevas[1].concepto.slice(0, 120))
})
