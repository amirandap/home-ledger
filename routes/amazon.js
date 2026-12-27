'use strict'
/** Pedidos de Amazon y los cargos del banco que los pagan (lib/amazon.js). */
const { Router } = require('express')
const multer = require('multer')
const { HttpError, campo } = require('../lib/http')
const amazon = require('../lib/amazon')

const router = Router()
const subir = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } })

const idsDe = (v, nombre) => {
  const ids = campo.ids(v, nombre)
  if (!ids.length) throw new HttpError(400, `Falta ${nombre}`)
  return ids
}

// GET /api/amazon?vista=emparejar|categoria|todos&anio= → { resumen, rows: [{ id, numero, fecha, total, moneda, cancelado, cuenta, sin_categoria, articulos, cargos }] }
router.get('/', async (req, res) => {
  const anio = campo.entero(req.query.anio, 'anio', { min: 1995, max: 2999, opcional: true })
  res.json(await amazon.listar({ vista: campo.opcion(req.query.vista, 'vista', amazon.VISTAS, { opcional: true }) || undefined, anio: anio && String(anio) }))
})

// POST /api/amazon/importar (multipart, campo "archivo") → { pedidos, articulos, repetidos, omitidos }
router.post('/importar', subir.single('archivo'), async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Falta el archivo')
  res.json(await amazon.importar(req.file.buffer))
})

// GET /api/amazon/sugerencias — qué cargo pagaría cada pedido; no escribe
router.get('/sugerencias', async (_req, res) => res.json(await amazon.sugerencias()))

// GET /api/amazon/pedidos/:id — la misma forma que cada fila de la lista
router.get('/pedidos/:id', async (req, res) => res.json(await amazon.uno(campo.entero(req.params.id, 'id'))))

// GET /api/amazon/pedidos/:id/cargos — cargos libres que podrían ser de ese pedido
router.get('/pedidos/:id/cargos', async (req, res) => res.json(await amazon.candidatos(campo.entero(req.params.id, 'id'))))

// PUT /api/amazon/pedidos { pares: [{ id, cargos: [movimiento_id], contar? }] } — la lista completa de cargos de cada pedido
router.put('/pedidos', async (req, res) => {
  const pares = req.body?.pares
  if (!Array.isArray(pares) || !pares.length || pares.length > 2000) throw new HttpError(400, 'pares debe ser una lista de 1 a 2,000 pedidos')
  await amazon.fijarCargos(pares.map(p => ({ id: campo.entero(p?.id, 'id'), cargos: [...new Set(campo.ids(p.cargos, 'cargos', { max: 20 }))], contar: p.contar === undefined ? undefined : campo.booleano(p.contar) })))
  res.json({ pedidos: pares.length })
})

// PUT /api/amazon/articulos { ids, categoria_id }
router.put('/articulos', async (req, res) => {
  res.json({ cambiados: await amazon.categorizar(idsDe(req.body?.ids, 'ids'), campo.entero(req.body.categoria_id, 'categoria_id', { opcional: true })) })
})

// GET /api/amazon/cargos — cobros de Amazon que no son de ningún pedido
router.get('/cargos', async (_req, res) => res.json(await amazon.cargosSinPedido()))

// PUT /api/amazon/cargos { ids, contar } — que vuelvan a contar como gasto, o no
router.put('/cargos', async (req, res) => {
  const cambiados = await amazon.contarCargos(idsDe(req.body?.ids, 'ids'), campo.booleano(req.body.contar))
  if (!cambiados) throw new HttpError(409, 'Esos cargos ya cambiaron. Recarga la página.')
  res.json({ cambiados })
})

module.exports = router
