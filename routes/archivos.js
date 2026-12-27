'use strict'
/** Abre el archivo guardado de una fila de `files`: estado de cuenta, factura o comprobante. */
const path = require('path')
const router = require('express').Router()
const db = require('../db')
const { HttpError, campo } = require('../lib/http')
const { TIPOS_ARCHIVO, extension, leer } = require('../lib/archivos')

const EN_PANTALLA = /^(application\/pdf|image\/)/

router.get('/:id', async (req, res) => {
  const f = await db.get('SELECT * FROM tr_files WHERE id = ?', [campo.entero(req.params.id, 'id')])
  if (!f) throw new HttpError(404, 'Ese archivo no existe')
  const datos = await leer(f.ruta)
  if (!datos) throw new HttpError(404, f.file_type === 'estado' && !f.ruta ? 'Este estado entró por correo, sin el original. Sube el archivo del banco en Cuentas y queda enlazado.' : 'El archivo no está guardado')
  const ext = extension(f.ruta)
  const tipo = TIPOS_ARCHIVO[ext]

  const nombre = `${path.parse(f.original_file_name || f.file_name).name}.${ext}`
  res.set({
    'Content-Type': tipo, 'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `${EN_PANTALLA.test(tipo) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(nombre)}`,
  })
  res.send(datos)
})

module.exports = router
