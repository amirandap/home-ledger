'use strict'
/** Subir archivos a mano, con el servicio de lectura simulado. */
const { test, before, after, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const base = require('./apoyo/base-falsa')
const { DIR: DATOS } = require('../lib/archivos')

const real = globalThis.fetch
let http
let responder
before(async () => {
  globalThis.fetch = async (url, init) => responder(url, init)
  http = await base.servir(app => app.use('/api/importar', require('../routes/importar')))
})
after(async () => { globalThis.fetch = real; await http.cerrar() })
const guardados = () => base.tabla('files').filter(f => f.ruta).map(f => path.join(DATOS, f.ruta))
beforeEach(t => {
  base.limpiar()
  process.env.FILE_PARSING_SERVICE_URL = 'http://lector'
  t.after(() => {
    guardados().forEach(r => fs.rmSync(r, { force: true }))
    for (const c of ['2001/03', '2001']) try { fs.rmdirSync(path.join(DATOS, c)) } catch { /* no se creó, o tiene algo más */ }
  })
})

const fila = (dia, concepto, monto) => ({ fecha: `${dia}/03/2001`, concepto, monto, moneda: 'DOP', tarjeta_cuenta: '2001' })
const lectura = () => Response.json({
  module: { id: 'bank-statement' }, template: { id: 'visa' },
  data: { issuer: { name: 'Scotiabank' }, account: { number: '50000005', maskedNumber: '****2001', type: 'visa' }, statementDate: '2001-03-20', transactions: [fila('10', 'VIAJE', -250), fila('10', 'VIAJE', -250)] },
})
const falla = (code, status = 422) => Response.json({ error: { code, message: 'x' } }, { status })
async function subir(archivos, campos = {}) {
  const form = new FormData()
  for (const [nombre, texto] of Object.entries(archivos)) form.append('archivos', new Blob([texto]), nombre)
  for (const [k, v] of Object.entries(campos)) form.append(k, v)
  return http.pedir('/api/importar', { method: 'POST', body: form })
}

test('sin el servicio configurado lo dice', async () => {
  delete process.env.FILE_PARSING_SERVICE_URL
  const r = await subir({ 'a.pdf': '%PDF-' })
  assert.equal(r.status, 503)
  assert.match(r.cuerpo.error, /FILE_PARSING_SERVICE_URL/)
})

test('importa un estado, guarda el original y al repetirlo no agrega nada', async () => {
  responder = lectura
  const [r] = (await subir({ 'estado marzo.pdf': '%PDF-1.4' })).cuerpo.resultados
  assert.deepEqual([r.ok, r.terminal, r.nuevos, r.repetidos, r.ya_estaba, r.mes], [true, 'VISA-2001', 2, 0, false, '2001-03'])
  assert.equal(guardados().length, 1)
  assert.equal(fs.readFileSync(guardados()[0], 'utf8'), '%PDF-1.4')
  const [otra] = (await subir({ 'copia.pdf': '%PDF-1.4' })).cuerpo.resultados
  assert.deepEqual([otra.id, otra.nuevos, otra.repetidos, otra.ya_estaba], [r.id, 0, 2, true])
})

test('subir el PDF de un estado que entró por correo enlaza el original', async () => {
  const { ingerirEstado } = require('../lib/ingesta/estado')
  await ingerirEstado({ file: { name: 'x.pdf' }, pipeline: { banco: 'Scotiabank', cuenta: '50000005', fecha_corte: '2001-03-20', rows: [fila('10', 'VIAJE', -250), fila('10', 'VIAJE', -250)] } })
  assert.equal(guardados().length, 0)
  responder = lectura
  const [r] = (await subir({ 'estado marzo.pdf': '%PDF-1.4' })).cuerpo.resultados
  assert.deepEqual([r.enlazado, r.nuevos], [true, 0])
  assert.deepEqual([base.tabla('files').length, base.tabla('movimientos').length], [1, 2])
  assert.ok(base.tabla('files')[0].ruta)
})

test('cada archivo trae su propio resultado y lo que hay que hacer', async () => {
  responder = async (_url, init) => {
    const { password } = JSON.parse(init.body.get('options'))
    if (init.body.get('module') !== 'bank-statement' || init.body.get('file').name === 'otro.pdf') return falla('NO_PARSER_MATCHED')
    return password === 'abc' ? lectura() : falla('PDF_PASSWORD_REQUIRED')
  }
  const { resultados } = (await subir({ 'clave.pdf': '%PDF-', 'otro.pdf': '%PDF-', 'nota.txt': 'x', 'falso.pdf': 'hola', 'vacio.csv': '' })).cuerpo
  assert.deepEqual(resultados.map(r => [r.archivo, r.ok, r.codigo]), [
    ['clave.pdf', false, 'PDF_PASSWORD_REQUIRED'], ['otro.pdf', false, 'NO_PARSER_MATCHED'], ['nota.txt', false, null], ['falso.pdf', false, null], ['vacio.csv', false, null],
  ])
  assert.ok(resultados.every(r => r.error))
  assert.equal(base.tabla('files').length, 0)
  assert.equal((await subir({ 'clave.pdf': '%PDF-' }, { clave: 'abc' })).cuerpo.resultados[0].ok, true)
})
