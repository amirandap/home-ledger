'use strict'
/** Contrato con n8n. Si una de estas pruebas cambia, hay que cambiar también el flujo que lo llama. */
const { test, before, after, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const base = require('./apoyo/base-falsa')

const LLAVE = 'llave-de-prueba'
let http
before(async () => { http = await base.servir(app => app.use('/parsing-api', require('../routes/ingesta'))) })
after(() => http.cerrar())
beforeEach(() => { base.limpiar(); process.env.INGEST_API_KEY = LLAVE })

const enviar = (ruta, body, headers = { 'x-api-key': LLAVE }) => http.pedir(`/parsing-api/email/${ruta}`, {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body),
})
const aviso = (messageId, { hora = '10:00', ...t } = {}) => ({
  email: { messageId, from: 'avisos@banco.example', subject: 'Consumo', date: `2026-12-10T${hora}:00Z`, account: 'buzon@example.com' },
  matched: true, template: { id: 'consumo', banco: 'Scotiabank' },
  transaction: { fecha: '10/12/2026', concepto: 'UBER *TRIP', monto: -250, moneda: 'DOP', banco: 'Scotiabank', tarjeta_cuenta: '2001', ...t },
})
const fila = (dia, concepto, monto, x = {}) => ({ fecha: `${dia}/12/2026`, concepto, monto, moneda: 'DOP', tarjeta_cuenta: '50000005', banco: 'Scotiabank', ...x })
const estado = (messageId, { nombre = 'estado.pdf', ...p } = {}) => ({
  file: { name: nombre }, email: { messageId },
  pipeline: { banco: 'Scotiabank', cuenta: '50000005', fecha_corte: '2026-12-20', rows: [fila('10', 'UBER *TRIP', -250), fila('10', 'UBER *TRIP', -250), fila('11', 'COLMADO', -90)], ...p },
})
const silenciar = t => t.mock.method(console, 'error', () => {})

test('health responde sin llave', async () => {
  const r = await http.pedir('/parsing-api/health')
  assert.deepEqual([r.status, r.cuerpo], [200, { status: 'ok', service: 'home-ledger-ingest', version: '1.0.0', mode: 'embedded' }])
})

test('sin llave configurada 503; mala o ausente 401; acepta Bearer', async t => {
  silenciar(t)
  for (const ruta of ['ingest', 'ingest-statement']) {
    assert.deepEqual((await enviar(ruta, {}, {})).cuerpo, { ok: false, error: 'API key inválida o ausente' })
    assert.equal((await enviar(ruta, {}, { 'x-api-key': 'otra' })).status, 401)
    assert.equal((await enviar(ruta, {}, { authorization: `Bearer ${LLAVE}` })).status, 400)
    delete process.env.INGEST_API_KEY
    const r = await enviar(ruta, {})
    assert.deepEqual([r.status, r.cuerpo], [503, { ok: false, error: 'Ingesta deshabilitada: falta INGEST_API_KEY en el servidor' }])
    process.env.INGEST_API_KEY = LLAVE
  }
})

test('los errores de cuerpo también son { ok: false, error }', async () => {
  const casos = [
    ['ingest', {}, 400, /email\.messageId es obligatorio/], ['ingest', '{mal', 400, /JSON/], ['ingest', { x: 'x'.repeat(2.2e6) }, 413, /2 MB/],
    ['ingest-statement', {}, 400, /file\.name es obligatorio/], ['ingest-statement', { file: { name: 'a.doc' } }, 400, /extension no soportada en "a\.doc"/],
    ['ingest-statement', { file: { name: 'a.pdf' }, pipeline: { rows: [] } }, 400, /pipeline\.rows vacio/],
  ]
  for (const [ruta, body, status, error] of casos) {
    const r = await enviar(ruta, body)
    assert.equal(r.status, status)
    assert.equal(r.cuerpo.ok, false)
    assert.match(r.cuerpo.error, error)
  }
})

test('un aviso se guarda una vez y su reintento es duplicado', async () => {
  const r = await enviar('ingest', aviso('a1'))
  assert.deepEqual([r.status, r.cuerpo], [201, { ok: true, duplicate: false, trackId: 1, status: 'parsed', avisoId: 1, kind: 'consumo', inserted: true }])
  const otra = await enviar('ingest', aviso('a1'))
  assert.deepEqual([otra.status, otra.cuerpo], [200, { ok: true, duplicate: true, trackId: 1, status: 'parsed', movimientoId: null, inserted: false }])
  const [a] = base.tabla('avisos')
  assert.deepEqual([a.banco, a.tarjeta_cuenta, a.terminal, a.cuenta_id, a.concepto, a.concepto_norm, a.tipo, a.estado], ['Scotiabank', '2001', 'VISA-2001', 5, 'UBER *TRIP', 'UBER', 'gasto', 'pendiente'])
})

test('lo que el parser no reconoce queda registrado con su motivo, y se puede reenviar cuando sí', async () => {
  const no = { email: { messageId: 'p1' }, matched: false, reason: 'Ninguna plantilla coincide' }
  const r = await enviar('ingest', no)
  assert.deepEqual([r.status, r.cuerpo], [201, { ok: true, duplicate: false, trackId: 1, status: 'skipped', reason: 'Ninguna plantilla coincide', movimientoId: null, inserted: false }])
  assert.equal((await enviar('ingest', no)).cuerpo.duplicate, true)
  assert.equal((await enviar('ingest', aviso('p1'))).cuerpo.status, 'parsed')
  assert.equal(base.tabla('email_messages')[0].error, null)
})

test('un aviso que falló no se contesta como duplicado: el reintento lo guarda', async t => {
  silenciar(t)
  base.fallarEn(/INSERT INTO tr_avisos/)
  const r = await enviar('ingest', aviso('a1'))
  assert.deepEqual([r.status, r.cuerpo], [500, { ok: false, error: 'Error interno' }])
  assert.deepEqual([base.tabla('email_messages')[0].status, base.tabla('email_messages')[0].error], ['error', 'la base no responde'])
  base.fallarEn(null)
  assert.deepEqual([(await enviar('ingest', aviso('a1'))).cuerpo.inserted, base.tabla('avisos').length, base.tabla('email_messages').length], [true, 1, 1])
})

test('uno que quedó a medias antes de este cambio (pending) también se procesa', async () => {
  base.tabla('email_messages').push({ id: 1, message_id: 'viejo', status: 'pending' })
  assert.equal((await enviar('ingest', aviso('viejo'))).status, 201)
  assert.equal(base.tabla('avisos').length, 1)
})

test('dos compras iguales el mismo día son dos avisos; el mismo correo por otro buzón, uno', async () => {
  await enviar('ingest', aviso('a1', { hora: '10:00' }))
  assert.equal((await enviar('ingest', aviso('a2', { hora: '18:30' }))).cuerpo.inserted, true)
  const copia = await enviar('ingest', aviso('a3', { hora: '18:30' }))
  assert.deepEqual([copia.cuerpo.inserted, copia.cuerpo.avisoId], [false, 2])
  assert.deepEqual(base.tabla('avisos').map(a => a.concepto), ['UBER *TRIP', 'UBER *TRIP (2)'])
})

test('un estado se importa con su terminal y sus cargos repetidos', async () => {
  const r = await enviar('ingest-statement', estado('e1'))
  assert.equal(r.status, 201)
  assert.deepEqual(r.cuerpo, {
    ok: true, duplicate: false, trackId: 1, status: 'statement-imported', estadoId: 1, inserted: 3, banco: 'VISA-2001', terminalResuelto: true, viaResolucion: 'numero-cuenta',
    cuenta: '50000005', cuentaId: 5, cuentaNombre: 'Visa', mesEstado: '2026-12', rows: 3, billInstance: null,
  })
  assert.deepEqual(base.tabla('movimientos').map(m => [m.concepto, m.banco, m.tipo, m.file_id]), [
    ['UBER *TRIP', 'VISA-2001', 'gasto', 1], ['UBER *TRIP (2)', 'VISA-2001', 'gasto', 1], ['COLMADO', 'VISA-2001', 'gasto', 1],
  ])
  const otra = await enviar('ingest-statement', estado('e1'))
  assert.deepEqual([otra.status, otra.cuerpo], [200, { ok: true, duplicate: true, trackId: 1, status: 'statement-imported', estadoId: 1, inserted: 0 }])
})

test('CSV: `inserted` es un objeto y otro adjunto del mismo correo no es duplicado', async () => {
  await enviar('ingest-statement', estado('e1'))
  const r = await enviar('ingest-statement', estado('e1', { nombre: 'estado.csv' }))
  assert.equal(r.status, 201)
  assert.deepEqual(r.cuerpo.inserted, { inserted: 0, skipped: 3, watermarkSkipped: 0 })
  assert.equal(base.tabla('files').length, 2)
})

test('un estado que falló se deshace entero y se puede reintentar', async t => {
  silenciar(t)
  base.fallarEn(/INSERT INTO tr_movimientos/)
  assert.equal((await enviar('ingest-statement', estado('e1'))).status, 500)
  assert.deepEqual([base.tabla('files').length, base.tabla('email_messages')[0].status], [0, 'error'])
  base.fallarEn(null)
  assert.equal((await enviar('ingest-statement', estado('e1'))).cuerpo.inserted, 3)
})

test('el estado de una tarjeta crea su factura, y reimportarlo la corrige', async () => {
  base.tabla('bill_templates').push({ id: 9, name: 'Visa', numero: '50000005' })
  const billing = { fechaLimitePago: '2027-01-14', balanceCorteDop: 9000, balanceCorteUsd: 0, pagoMinimoDop: 450 }
  assert.deepEqual((await enviar('ingest-statement', estado('e1', { billing }))).cuerpo.billInstance, { action: 'created', instanceId: 1, templateId: 9, templateName: 'Visa' })
  assert.equal((await enviar('ingest-statement', estado('e2', { billing: { ...billing, balanceCorteDop: 9500 } }))).cuerpo.billInstance.action, 'updated')
  const [b] = base.tabla('bill_instances')
  assert.deepEqual([b.period_label, b.due_date, b.total_amount, b.total_amount_usd, b.minimum_due_amount], ['2026-12', '2027-01-14', 9500, null, 450])
})

test('dos correos distintos con el mismo uid son dos avisos', async () => {
  for (const id of ['u1', 'u2']) {
    const a = aviso(id, { concepto: `TIENDA ${id}` })
    a.email.uid = 77
    assert.equal((await enviar('ingest', a)).status, 201)
  }
  assert.deepEqual([base.tabla('avisos').length, base.tabla('email_messages').map(e => e.uid)], [2, [null, null]])
})

test('un CSV con varias tarjetas de una cuenta sin asignar se puede volver a importar', async () => {
  const rows = ['11110001', '11110002'].map(t => fila('12', 'COMPRA', -50, { banco: 'APAP', tarjeta_cuenta: t }))
  const csv = id => estado(id, { nombre: 'apap.csv', banco: 'APAP', cuenta: '11110001', rows })
  assert.equal((await enviar('ingest-statement', csv('c1'))).cuerpo.inserted.inserted, 2)
  const otra = await enviar('ingest-statement', csv('c2'))
  assert.deepEqual([otra.status, otra.cuerpo.inserted.inserted, base.tabla('movimientos').length], [201, 0, 2])
})

test('un documento que solo trae US$ no borra la deuda en RD$', async () => {
  base.tabla('bill_templates').push({ id: 9, name: 'Visa', numero: '50000005' })
  const con = billing => estado(`m${Object.keys(billing)[1]}`, { billing })
  await enviar('ingest-statement', con({ fechaLimitePago: '2027-01-14', balanceCorteDop: 9000, pagoMinimoDop: 450 }))
  await enviar('ingest-statement', con({ fechaLimitePago: '2027-01-14', balanceCorteUsd: 30 }))
  const [b] = base.tabla('bill_instances')
  assert.deepEqual([b.total_amount, b.minimum_due_amount, b.total_amount_usd], [9000, 450, 30])
})
