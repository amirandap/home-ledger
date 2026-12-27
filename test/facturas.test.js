'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { ocurrencias, pasoEnMeses, interpretar } = require('../lib/facturas')
const { puntuar } = require('../lib/sugerencias')

const vencen = (p, desde, hasta) => ocurrencias({ recurrence_frequency: 'monthly', recurrence_interval: 1, ...p }, desde, hasta).map(o => o.vence)
const etiquetas = (p, desde, hasta) => ocurrencias({ recurrence_frequency: 'monthly', recurrence_interval: 1, ...p }, desde, hasta).map(o => o.periodo)

test('el día 31 se recorta en los meses cortos', () => {
  assert.deepEqual(vencen({ due_day_of_month: 31 }, '2027-01-01', '2027-04-30'), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'])
  assert.deepEqual(vencen({ due_day_of_month: 31 }, '2028-02-01', '2028-02-29'), ['2028-02-29'])
})

test('cada dos semanas sigue la fecha de referencia', () => {
  const p = { recurrence_frequency: 'weekly', recurrence_interval: 2, billing_anchor_date: '2026-12-04' }
  assert.deepEqual(vencen(p, '2026-12-01', '2027-01-15'), ['2026-12-04', '2026-12-18', '2027-01-01', '2027-01-15'])
  assert.deepEqual(etiquetas(p, '2026-11-15', '2026-12-05'), ['2026-11-20', '2026-12-04'])
})

test('una anual sale una vez al año, también si el intervalo quedó guardado en meses', () => {
  assert.equal(pasoEnMeses({ recurrence_frequency: 'yearly', recurrence_interval: 12 }), 12)
  assert.equal(pasoEnMeses({ recurrence_frequency: 'yearly', recurrence_interval: 1 }), 12)
  assert.equal(pasoEnMeses({ recurrence_frequency: 'yearly', recurrence_interval: 2 }), 24)
  assert.equal(pasoEnMeses({ recurrence_frequency: 'quarterly', recurrence_interval: 3 }), 3)
  assert.equal(pasoEnMeses({ recurrence_frequency: 'monthly', recurrence_interval: 24 }), 24)
  const p = { recurrence_frequency: 'yearly', recurrence_interval: 12, due_day_of_month: 8, ultimo_periodo: '2026-01' }
  assert.deepEqual(vencen(p, '2026-01-01', '2029-12-31'), ['2026-01-08', '2027-01-08', '2028-01-08', '2029-01-08'])
  assert.deepEqual(etiquetas({ recurrence_interval: 24, due_day_of_month: 1, billing_anchor_date: '2025-06-01' }, '2025-01-01', '2030-01-01'), ['2025-06', '2027-06', '2029-06'])
})

test('ajustar al viernes adelanta el fin de semana, aunque cambie de mes', () => {
  assert.deepEqual(vencen({ due_day_of_month: 30, ajustar_viernes: 1 }, '2027-01-01', '2027-02-28'), ['2027-01-29', '2027-02-26'])
  const primero = { due_day_of_month: 1, ajustar_viernes: 1 }
  assert.deepEqual(etiquetas(primero, '2027-07-25', '2027-07-31'), ['2027-08'])
  assert.deepEqual(vencen(primero, '2027-07-25', '2027-07-31'), ['2027-07-30'])
  assert.deepEqual(vencen({ recurrence_frequency: 'weekly', billing_anchor_date: '2027-01-02', ajustar_viernes: 1 }, '2027-01-01', '2027-01-08'), ['2027-01-01', '2027-01-08'])
})

test('nada antes del inicio ni después del fin', () => {
  assert.deepEqual(vencen({ due_day_of_month: 5, start_date: '2026-12-26', end_date: '2027-02-10' }, '2026-12-01', '2027-06-30'), ['2027-01-05', '2027-02-05'])
})

const tasas = { tasa: () => ({ valor: 60 }) }
const fila = extra => ({ id: 1, name: 'Luz', currency_code: 'DOP', total_amount: 1000, due_date: '2026-12-10', status: 'pending', source_type: 'auto', ...extra })
const pago = (monto, moneda = 'DOP', extra) => ({ allocated_amount: monto, moneda, fecha: '09/12/2026', ...extra })
const leer = (f, pagos = []) => interpretar(fila(f), pagos, { fechaHoy: '2026-12-26', tasas })

test('estado y saldo salen de los pagos', () => {
  assert.equal(leer().estado, 'vencida')
  assert.equal(leer({ autopay_enabled: 1 }).estado, 'por_confirmar')
  assert.equal(leer({}, [pago(1000)]).estado, 'pagada')
  const parcial = leer({}, [pago(400)])
  assert.deepEqual([parcial.estado, parcial.dop.saldo, parcial.parcial], ['vencida', 600, true])
  assert.equal(leer({}, [pago(1000), pago(1000, 'DOP', { allocation_type: 'reversal' })]).dop.saldo, 1000)
})

test('una tarjeta con US$ se puede pagar entera en RD$', () => {
  const t = { es_tarjeta: 1, total_amount_usd: 10 }
  assert.equal(leer(t, [pago(1000)]).usd.saldo, 10)
  assert.equal(leer(t, [pago(1000)]).estado, 'vencida')
  assert.equal(leer(t, [pago(1600)]).estado, 'pagada')
  assert.equal(leer(t, [pago(1595)]).estado, 'pagada', 'la tasa del banco no es exactamente la del mes')
  assert.equal(leer(t, [pago(1300)]).usd.saldo, 5)
})

test('sin monto o con monto estimado, el pago dice cuánto era', () => {
  assert.equal(leer({ total_amount: 0 }).sin_monto, true)
  assert.equal(leer({ total_amount: 0 }).estado, 'vencida')
  assert.deepEqual([leer({ total_amount: 0 }, [pago(730)]).estado, leer({ total_amount: 0 }, [pago(730)]).dop.total], ['pagada', 730])
  assert.deepEqual([leer({ is_variable_amount: 1 }, [pago(890)]).estado, leer({ is_variable_amount: 1 }, [pago(890)]).dop.total], ['pagada', 890])
  assert.equal(leer({ is_variable_amount: 1 }, [pago(300)]).estado, 'vencida', 'muy por debajo es un abono')
  assert.equal(leer({ is_variable_amount: 1, source_type: 'manual' }, [pago(890)]).dop.saldo, 110)
})

test('una sugerencia necesita algo más que el monto y la fecha', () => {
  const p = { vence: '2026-12-10', dop: { saldo: 1000, minimo: null }, usd: { saldo: 0, minimo: null }, nombre: 'Agua', proveedor: 'Acueducto Municipal', clase: 'fija', categoria_id: 8 }
  const nada = { conceptos: new Set(), reglas: [] }
  const m = c => ({ concepto: c, libre: 1000, moneda: 'DOP', iso: '2026-12-09', categoria_id: null })
  assert.equal(puntuar(p, m('PAGO ACUEDUCTO MUNICIPAL'), nada, tasas).puntaje, 95)
  assert.equal(puntuar(p, m('TIENDA CUALQUIERA'), nada, tasas).quien, 0)
  assert.equal(puntuar(p, m('TIENDA CUALQUIERA'), { conceptos: new Set(['TIENDA CUALQUIERA']), reglas: [] }, tasas).puntaje, 100)
})
