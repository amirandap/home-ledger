'use strict'
/** Reportes de Análisis. Las definiciones están en lib/finanzas.js y lib/analisis.js. */
const { Router } = require('express')
const db = require('../db')
const { campo, HttpError } = require('../lib/http')
const { mesActual, sumarMeses, rangoMeses } = require('../lib/fechas')
const f = require('../lib/finanzas')
const analisis = require('../lib/analisis')

const router = Router()

/** Lee ?desde&hasta (AAAA-MM). Por defecto, los últimos 12 meses. Máximo 10 años. */
function rango(q) {
  const hasta = campo.mes(q.hasta, 'hasta', { opcional: true }) || mesActual()
  const desde = campo.mes(q.desde, 'desde', { opcional: true }) || sumarMeses(hasta, -11)
  if (desde > hasta) throw new HttpError(400, 'El mes inicial es posterior al final')
  if (rangoMeses(desde, hasta).length > 120) throw new HttpError(400, 'El rango admite hasta 10 años')
  return [desde, hasta]
}

// GET /api/finanzas/meses → { primero, ultimo, actual }: qué meses se pueden elegir.
router.get('/meses', async (_req, res) => {
  const r = await db.get(`SELECT MIN(${f.MES}) AS primero, MAX(${f.MES}) AS ultimo FROM tr_movimientos m WHERE ${f.CONTABLE} AND ${f.CON_FECHA}`)
  res.json({ primero: r.primero, ultimo: r.ultimo, actual: mesActual() })
})

// GET /api/finanzas/serie?desde&hasta → ingreso, gasto y neto de cada mes. `completos`: solo meses cerrados y con datos, para los promedios.
router.get('/serie', async (req, res) => {
  const [desde, hasta] = rango(req.query)
  const meses = await f.serie(desde, hasta)
  const cerrados = meses.filter(m => m.mes < mesActual() && (m.ingreso || m.gasto))
  res.json({ desde, hasta, meses, total: f.totalizar(meses), completos: { ...f.totalizar(cerrados), n: cerrados.length } })
})

router.get('/mes', async (req, res) => res.json(await analisis.mes(campo.mes(req.query.mes, 'mes', { opcional: true }) || mesActual())))
router.get('/rubros', async (req, res) => res.json(await analisis.rubros(...rango(req.query))))
// :id es un rubro o 'ninguna' (lo que no tiene categoría).
router.get('/rubros/:id', async (req, res) => res.json(await analisis.rubro(req.params.id === 'ninguna' ? null : campo.entero(req.params.id, 'categoría'), ...rango(req.query))))
router.get('/recurrentes', async (_req, res) => res.json(await analisis.recurrentes()))
router.get('/habitos', async (req, res) => res.json(await analisis.habitos(...rango(req.query))))

module.exports = router
