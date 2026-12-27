'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { createClient, bankStatementData } = require('../lib/file-parsing-client')
const envelope = { module: 'bank-statement', parser: 'bank-statement.bsc-card-pdf', template: 'bsc-credit-pdf', data: { issuer: { id: 'bsc' }, account: { maskedNumber: '****1234' }, statementDate: '2026-09-30', transactions: [{ fecha: '01/09/2026', monto: -12, moneda: 'USD', banco: 'Banco Santa Cruz' }, { fecha: '02/09/2026', monto: -20, moneda: 'DOP' }] } }

test('pide a /v1/parse con multipart, la llave y la contraseña de ese archivo', async () => {
  const client = createClient({ baseUrl: 'http://parser/', apiKey: 'test-key', fetchImpl: async (url, init) => {
    assert.equal(url, 'http://parser/v1/parse')
    assert.equal(init.headers['x-api-key'], 'test-key')
    assert.equal(init.body.get('module'), 'bank-statement')
    assert.equal(init.body.get('template'), 'bsc-credit-pdf')
    assert.equal(init.body.get('parser'), 'auto')
    assert.deepEqual(JSON.parse(init.body.get('options')), { allowOcrFallback: true, password: 'only-this-file' })
    assert.equal(await init.body.get('file').text(), '%PDF-test')
    assert.ok(init.signal)
    return Response.json(envelope)
  } })
  assert.deepEqual(await client.parse({ buffer: Buffer.from('%PDF-test'), fileName: 'statement.pdf', template: 'bsc-credit-pdf', password: 'only-this-file' }), envelope)
})

test('bankStatementData conserva montos y monedas; de la tarjeta, los últimos cuatro', () => {
  const parsed = bankStatementData(envelope)
  assert.equal(parsed.card_last4, '1234')
  assert.equal(parsed.fecha_corte, '2026-09-30')
  assert.deepEqual(parsed.rows.map(row => [row.monto, row.moneda]), [[-12, 'USD'], [-20, 'DOP']])
})

test('una lectura dudosa o de otro módulo no se importa', () => {
  assert.throws(() => bankStatementData({ ...envelope, needsReview: true }), { code: 'PARSING_REVIEW_REQUIRED' })
  assert.throws(() => bankStatementData({ ...envelope, module: 'invoice' }), { code: 'INVALID_PARSING_RESPONSE' })
})

test('el código del servicio se conserva y el mensaje dice qué hacer', async () => {
  const client = createClient({ baseUrl: 'http://parser', fetchImpl: async () => Response.json({ error: { code: 'PDF_PASSWORD_REQUIRED', message: 'Password required' } }, { status: 422 }) })
  await assert.rejects(client.parse({ buffer: Buffer.from('x'), fileName: 'a.pdf' }), { status: 422, code: 'PDF_PASSWORD_REQUIRED', message: /contraseña/ })
})

test('sin configurar, sin conexión o con una respuesta ilegible', async () => {
  const client = createClient({ baseUrl: 'http://parser', fetchImpl: async url => {
    assert.equal(url, 'http://parser/v1/modules')
    return Response.json({ modules: [{ id: 'bank-statement' }] })
  } })
  assert.equal((await client.modules()).modules[0].id, 'bank-statement')
  await assert.rejects(createClient({ baseUrl: '' }).modules(), { code: 'PARSING_SERVICE_NOT_CONFIGURED' })
  await assert.rejects(createClient({ baseUrl: 'http://parser', fetchImpl: async () => new Response('<html>') }).modules(), { code: 'INVALID_PARSING_RESPONSE' })
  await assert.rejects(createClient({ baseUrl: 'http://parser', fetchImpl: async () => { throw new Error('network') } }).modules(), { code: 'PARSING_SERVICE_UNAVAILABLE' })
  // Un 401 del servicio no puede llegar al navegador como sesión vencida.
  await assert.rejects(createClient({ baseUrl: 'http://parser', fetchImpl: async () => Response.json({ error: 'no' }, { status: 401 }) }).modules(), { status: 502, message: /FILE_PARSING_SERVICE_API_KEY/ })
})
