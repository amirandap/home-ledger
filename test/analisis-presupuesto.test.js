const { test } = require('node:test')
const assert = require('node:assert/strict')
const { clasificarRecurrente } = require('../lib/analisis')
const { evaluar, redondear } = require('../lib/presupuesto')

const meses = (montos, inicio = 1) => montos.map((total, i) => ({ mes: `2026-${String(inicio + i).padStart(2, '0')}`, total, n: 1 }))
const clasificar = (montos, opciones = {}) => clasificarRecurrente({ meses: meses(montos), ultima: opciones.ultima || '2026-06-10' }, { cubierto: '2026-06-20', fechaHoy: '2026-06-25', ...opciones })

test('suscripción que sube de precio: sigue siendo fija y cuesta lo de hoy', () => {
  const r = clasificar([10, 10, 10, 12, 12, 12])
  assert.equal(r.clase, 'fijo')
  assert.deepEqual(r.cambio, { de: 10, a: 12, pct: 20, desde: '2026-04' })
  assert.equal(r.al_anio, 144)
})

test('un servicio que varía no es una subida de precio, y volver a un monto anterior tampoco', () => {
  assert.equal(clasificar([6500, 7100, 6800, 7300, 6600, 7000]).clase, 'parecido')
  assert.equal(clasificar([2000, 2000, 4000, 4000, 2000, 2000]).cambio, null)
  assert.equal(clasificar([500, 3000, 900, 7000, 200, 4000]).clase, 'variable')
})

test('deja de estar activo solo cuando su cuenta ya tiene datos posteriores al cobro esperado', () => {
  assert.equal(clasificar([10, 10, 10, 10], { ultima: '2026-04-10', cubierto: '2026-04-28' }).activo, true)
  assert.equal(clasificar([10, 10, 10, 10], { ultima: '2026-04-10', cubierto: '2026-06-20' }).activo, false)
})

test('el ritmo del presupuesto sale de cuándo se gasta, no de repartir por días', () => {
  const alquiler = evaluar({ presupuesto: 50000, gastado: 48500, habitual: 48500, habitualHoy: 48500, avance: 0.2, alertaPct: 80 })
  assert.equal(alquiler.estado, 'bien')
  assert.equal(alquiler.proyectado, 48500)
  const comida = evaluar({ presupuesto: 10000, gastado: 7000, habitual: 12000, habitualHoy: 6000, avance: 0.5, alertaPct: 80 })
  assert.equal(comida.estado, 'riesgo')
  assert.equal(comida.proyectado, 13000)
  assert.equal(evaluar({ presupuesto: 100, gastado: 100, habitual: 0, habitualHoy: 0, avance: 1, alertaPct: 80 }).estado, 'bien')
  assert.equal(evaluar({ presupuesto: 100, gastado: 101, habitual: null, habitualHoy: null, avance: 0.5, alertaPct: 80 }).queda, -1)
})

test('los montos sugeridos se redondean hacia arriba', () => {
  assert.deepEqual([830, 1234, 11748].map(redondear), [850, 1300, 12000])
})
