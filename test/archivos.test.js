'use strict'
const { test, before, after, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const base = require('./apoyo/base-falsa')
const archivos = require('../lib/archivos')

const DATOS = archivos.DIR

const carpeta = `prueba-${process.pid}`
const fuera = fs.mkdtempSync(path.join(os.tmpdir(), 'fuera-'))
let http
before(async () => {
  fs.mkdirSync(path.join(DATOS, carpeta), { recursive: true })
  for (const [n, t] of [['a.pdf', '%PDF-1.4'], ['b.csv', 'x,y'], ['respaldo.sql', 'dump'], ['pagina.html', '<script>']]) fs.writeFileSync(path.join(DATOS, carpeta, n), t)
  fs.writeFileSync(path.join(fuera, 'ajeno.pdf'), 'ajeno')
  fs.symlinkSync(path.join(fuera, 'ajeno.pdf'), path.join(DATOS, carpeta, 'enlace.pdf'))
  http = await base.servir(app => app.use('/api/archivos', require('../routes/archivos')))
})
after(async () => {
  await http.cerrar()
  fs.rmSync(path.join(DATOS, carpeta), { recursive: true })
  fs.rmSync(fuera, { recursive: true })
})
beforeEach(() => base.limpiar())

const abrir = ({ ruta = null, file_name = 'x', original_file_name = null }) => {
  const files = base.tabla('files')
  files.push({ id: files.length + 1, ruta, file_name, original_file_name, file_type: 'estado' })
  return http.pedir(`/api/archivos/${files.length}`)
}

test('un PDF se ve en pantalla con su nombre original; un CSV se descarga', async () => {
  const pdf = await abrir({ ruta: `${carpeta}/a.pdf`, original_file_name: 'estado año.PDF' })
  assert.deepEqual([pdf.status, pdf.texto, pdf.headers.get('content-type'), pdf.headers.get('x-content-type-options')], [200, '%PDF-1.4', 'application/pdf', 'nosniff'])
  assert.equal(pdf.headers.get('content-disposition'), "inline; filename*=UTF-8''estado%20a%C3%B1o.pdf")
  assert.match((await abrir({ ruta: `${carpeta}/b.csv` })).headers.get('content-disposition'), /^attachment/)
})

test('no sale nada que no sea un documento ni nada de fuera de su carpeta', async () => {
  for (const ruta of [`${carpeta}/respaldo.sql`, `${carpeta}/pagina.html`, `${carpeta}/enlace.pdf`, '../package.json', `../../../../../..${fuera}/ajeno.pdf`, path.join(fuera, 'ajeno.pdf'), carpeta]) {
    assert.equal((await abrir({ ruta })).status, 404, ruta)
  }
  assert.equal((await http.pedir('/api/archivos/99')).status, 404)
  assert.equal((await http.pedir('/api/archivos/..%2Fpackage.json')).status, 400)
  assert.equal(await archivos.leer(`${carpeta}/a.pdf\0.png`), null)
})

test('guardar, pesar y borrar en la carpeta', async () => {
  const d = archivos.enDisco(path.join(fuera, 'nuevo'))
  assert.equal(await d.leer('x/m.pdf'), null)
  await d.guardar('x/m.pdf', Buffer.from('hola'))
  assert.deepEqual([await d.pesar('x/m.pdf'), String(await d.leer('x/m.pdf')), fs.readdirSync(path.join(fuera, 'nuevo/x'))], [4, 'hola', ['m.pdf']])
  await d.borrar('x/m.pdf')
  await d.borrar('x/m.pdf')
  assert.equal(await d.pesar('x/m.pdf'), null)
  await assert.rejects(archivos.guardar('../fuera.pdf', Buffer.from('x')), /no válida/)
})

test('en R2 firma cada petición; lo que no está es null y un error no pasa por ausente', async t => {
  const pedidos = []
  let estado = 200
  t.mock.method(globalThis, 'fetch', async (r, init) => {
    const q = new Request(r, init)
    pedidos.push([q.method, q.url, q.headers.get('authorization')])
    return new Response(estado === 200 ? 'hola' : 'x', { status: estado, headers: { 'content-length': '4' } })
  })
  const r = archivos.enR2({ cuenta: 'cta', bucket: 'docs', llave: 'AK', secreto: 'SK' })
  await r.guardar('evidencia/a b.pdf', Buffer.from('hola'))
  assert.deepEqual([String(await r.leer('evidencia/a b.pdf')), await r.pesar('evidencia/a b.pdf')], ['hola', 4])
  assert.deepEqual(pedidos.map(p => p[0]), ['PUT', 'GET', 'HEAD'])
  assert.ok(pedidos.every(p => p[1] === 'https://cta.r2.cloudflarestorage.com/docs/evidencia/a%20b.pdf' && /^AWS4-HMAC-SHA256 Credential=AK\/\d{8}\/auto\/s3\//.test(p[2]) && !p[2].includes('SK')))
  estado = 404
  assert.equal(await r.leer('a.pdf'), null)
  await assert.rejects(r.guardar('a.pdf', Buffer.from('x')), /404/)
  estado = 403
  await assert.rejects(r.leer('a.pdf'), /403/)
})
