const { test } = require('node:test')
const assert = require('node:assert/strict')
const { calcularSaldo, evolucion } = require('../lib/saldos')
const { mesesDe } = require('../lib/estados')

const dia = (fecha, total, extra) => ({ fecha, moneda: 'DOP', total, n: 1, de_estado: true, ...extra })
const aviso = (fecha, monto, moneda = 'DOP') => ({ fecha, moneda, monto })

test('saldo = saldo inicial + movimientos desde esa fecha + avisos que ningún estado cubre', () => {
  const r = calcularSaldo({
    moneda: 'DOP', ancla: { monto: 1000, fecha: '2026-10-10' },
    dias: [dia('2026-10-09', -999), dia('2026-10-10', -100), dia('2026-10-20', 50.25)],
    avisos: [aviso('2026-10-05', -7), aviso('2026-10-15', -8), aviso('2026-10-25', -30)],
  })
  assert.equal(r.saldo.DOP, 920.25)
  assert.deepEqual([r.movido.DOP, r.por_confirmar.DOP, r.n_movimientos, r.n_avisos, r.avisos_omitidos], [-49.75, -30, 2, 1, 1])
})

test('un movimiento anotado a mano no da por cubiertos los avisos anteriores a él', () => {
  const r = calcularSaldo({
    moneda: 'DOP', ancla: { monto: 0, fecha: '2026-10-01' },
    dias: [dia('2026-10-10', 100), dia('2026-10-30', -5, { de_estado: false })], avisos: [aviso('2026-10-20', -40)],
  })
  assert.equal(r.saldo.DOP, 55)
})

test('las monedas no se mezclan: el saldo inicial entra en la de la cuenta', () => {
  const r = calcularSaldo({ moneda: 'USD', ancla: { monto: 500, fecha: '2026-10-01' }, dias: [dia('2026-10-02', 60, { moneda: 'USD' }), dia('2026-10-03', 200)], avisos: [aviso('2026-10-09', -10.5, 'USD')] })
  assert.deepEqual(r.saldo, { DOP: 200, USD: 549.5 })
})

test('la curva termina en el mismo saldo, aunque empiece después del saldo inicial', () => {
  const lineas = { dias: [dia('2026-10-02', -100), dia('2026-10-08', 40)], avisos: [aviso('2026-10-09', -15)] }
  const puntos = evolucion({ moneda: 'DOP', saldo_inicial: 1000, saldo_inicial_fecha: '2026-10-01' }, lineas, { hasta: '2026-10-10', dias: 5 })
  assert.deepEqual(puntos[0], { fecha: '2026-10-05', saldo: 900, cambio: 0 })
  assert.deepEqual(puntos.at(-1), { fecha: '2026-10-10', saldo: 925, cambio: 0 })
})

test('el mes de un estado: el del corte en una tarjeta, los que cubre en un banco', () => {
  assert.deepEqual(mesesDe({ cuenta_tipo: 'tarjeta', fecha_desde: '2026-10-13', fecha_hasta: '2026-11-12', fecha_corte: '2026-11-12', mes_estado: '2026-10' }), ['2026-11'])
  assert.deepEqual(mesesDe({ cuenta_tipo: 'banco', fecha_desde: '2026-10-01', fecha_hasta: '2026-12-03' }), ['2026-10', '2026-11'])
  assert.deepEqual(mesesDe({ mes_estado: '2026-09' }), ['2026-09'])
  assert.deepEqual(mesesDe({}), [])
})
