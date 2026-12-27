'use strict'
/** Subir estados de cuenta y comprobantes a mano (Cuentas → Subir). */
const fs = require('fs')
const os = require('os')
const multer = require('multer')
const router = require('express').Router()
const { HttpError, campo } = require('../lib/http')
const { createClient, configurado } = require('../lib/file-parsing-client')
const { importarArchivo } = require('../lib/ingesta/subir')

const MAX_MB = 25
const MAX_ARCHIVOS = 20
// A disco: veinte PDF en memoria pasan del límite con el que pm2 reinicia el proceso.
const recibir = multer({ dest: os.tmpdir(), defParamCharset: 'utf8', limits: { fileSize: MAX_MB * 1024 * 1024, files: MAX_ARCHIVOS } }).array('archivos')

function exigirServicio(_req, _res, next) {
  if (!configurado()) throw new HttpError(503, 'Falta configurar el servicio que lee documentos: define FILE_PARSING_SERVICE_URL en el servidor')
  next()
}

/** Formatos de banco que el servicio sabe leer, para elegir uno a mano. */
router.get('/plantillas', exigirServicio, async (_req, res) => {
  const { modules = [] } = await createClient().modules()
  const lista = modules.find(m => (m.id || m.module) === 'bank-statement')?.templates || []
  res.json(lista.map(t => ({ id: t.id, nombre: t.name || t.id, tipos: t.fileTypes || [] })))
})

/**
 * multipart: `archivos` (uno o varios), `clave` del PDF y `plantilla`, opcionales.
 * Un archivo que falla no detiene a los demás: cada uno trae su resultado o su error.
 */
router.post('/', exigirServicio, recibir, async (req, res) => {
  const archivos = req.files || []
  try {
    if (!archivos.length) throw new HttpError(400, 'Elige al menos un archivo')
    const clave = campo.texto(req.body?.clave, 'clave', { max: 128, opcional: true })
    const plantilla = campo.texto(req.body?.plantilla, 'plantilla', { max: 100, opcional: true }) || 'auto'
    const resultados = []
    for (const a of archivos) {
      try {
        resultados.push({ archivo: a.originalname, ok: true, ...await importarArchivo({ ruta: a.path, nombre: a.originalname, clave, plantilla }) })
      } catch (e) {
        if (!e.expuesto) console.error(`[importar] ${a.originalname}:`, e)
        resultados.push({ archivo: a.originalname, ok: false, error: e.expuesto ? e.message : 'No se pudo guardar. Vuelve a intentarlo.', codigo: e.expuesto ? e.code || null : 'SIN_GUARDAR' })
      }
    }
    res.json({ resultados })
  } finally {
    await Promise.all(archivos.map(a => fs.promises.rm(a.path, { force: true })))
  }
})

module.exports = router
