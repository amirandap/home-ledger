'use strict'
/** Facturas y comprobantes de pago en archivo. Montado en /api/documentos. Se ven por GET /api/archivos/:id. */
const router = require('express').Router()
const multer = require('multer')
const { HttpError, campo } = require('../lib/http')
const documentos = require('../lib/documentos')

const MAX_BYTES = 15 * 1024 * 1024
const subir = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } })

const id = req => campo.entero(req.params.id, 'el documento')

// GET /api/documentos/sueltos → { documentos }: los que no están en ningún período ni movimiento
router.get('/sueltos', async (_req, res) => res.json({ documentos: await documentos.sueltos() }))

// POST /api/documentos (multipart: archivo, tipo, periodo_id?, movimiento_id?, notas?, reemplaza?) → el documento; `aplicada` si su monto pasó al período
router.post('/', subir.single('archivo'), async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Falta el archivo')
  const b = req.body
  res.status(201).json(await documentos.guardar({
    buffer: req.file.buffer,
    // multer entrega el nombre en latin1; el navegador lo manda en UTF-8.
    nombre: Buffer.from(req.file.originalname, 'latin1').toString('utf8'),
    tipo: campo.opcion(b.tipo || 'factura', 'el tipo', documentos.TIPOS),
    periodoId: campo.entero(b.periodo_id, 'la factura', { opcional: true }),
    movimientoId: campo.entero(b.movimiento_id, 'el movimiento', { opcional: true }),
    notas: campo.texto(b.notas, 'la nota', { max: 2000, opcional: true }),
    reemplaza: campo.entero(b.reemplaza, 'el documento anterior', { opcional: true }),
  }))
})

// PUT /api/documentos/:id { notas?, periodo_id?, tipo? } → el documento. Lo que no viene no cambia.
router.put('/:id', async (req, res) => {
  const b = req.body || {}
  const cambios = {}
  if ('notas' in b) cambios.notas = campo.texto(b.notas, 'la nota', { max: 2000, opcional: true })
  if ('periodo_id' in b) cambios.periodo_id = campo.entero(b.periodo_id, 'la factura', { opcional: true })
  if ('tipo' in b) cambios.tipo = campo.opcion(b.tipo, 'el tipo', documentos.TIPOS)
  res.json(await documentos.editar(id(req), cambios))
})

router.delete('/:id', async (req, res) => {
  await documentos.quitar(id(req))
  res.json({ ok: true })
})

module.exports = router
