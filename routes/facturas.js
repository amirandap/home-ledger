'use strict'
/** Facturas recurrentes, sus períodos y los pagos vinculados. Montado en /api/facturas. */
const router = require('express').Router()
const { HttpError, campo } = require('../lib/http')
const { hoy, mesActual, sumarDias, esISO, esMes } = require('../lib/fechas')
const { r2 } = require('../lib/dinero')
const config = require('../lib/config')
const facturas = require('../lib/facturas')
const plantillas = require('../lib/plantillas')
const { sugerencias, candidatos } = require('../lib/sugerencias')
const { documentosDe } = require('../lib/documentos')

const ATRAS_MAX_DIAS = 3650

const id = (req, clave = 'id', nombre = 'la factura') => campo.entero(req.params[clave], nombre)
const conDocumentos = async p => ({ ...p, documentos: (await documentosDe([p])).get(p.id) || [] })

function sumar(lista, parte) {
  const t = { n: lista.length, dop: 0, usd: 0, sin_monto: 0 }
  for (const p of lista) { t.dop += p.dop[parte]; t.usd += p.usd[parte]; if (p.sin_monto) t.sin_monto++ }
  return { ...t, dop: r2(t.dop), usd: r2(t.usd) }
}

// GET /api/facturas?dias=&todas=1 → { hoy, mes, hasta, periodos, pagadas, antiguas, totales: { por_pagar, por_cobrar, vencido, pagado, cobrado } }
// `periodos` son los que faltan por pagar o cobrar; `antiguas`, cuántas vencidas quedaron fuera por viejas.
router.get('/', async (req, res) => {
  const dias = campo.entero(req.query.dias, 'los días', { opcional: true, max: 366 }) ?? config.valor('facturas.horizonte_dias')
  const atras = config.valor('inicio.vencidos_dias')
  const [lista, pagadas] = await Promise.all([facturas.agenda({ dias, atras: ATRAS_MAX_DIAS }), facturas.pagadasEn(mesActual())])
  const limite = sumarDias(hoy(), -atras)
  const visibles = lista.filter(p => !p.fuera_de_agenda)
  const periodos = campo.booleano(req.query.todas) ? visibles : visibles.filter(p => p.vence >= limite)
  const cerradas = pagadas.filter(p => !p.fuera_de_agenda)
  const salen = periodos.filter(p => p.sentido === 'sale')
  res.json({
    hoy: hoy(), mes: mesActual(), hasta: sumarDias(hoy(), dias), periodos, pagadas: cerradas, antiguas: visibles.length - periodos.length,
    totales: {
      por_pagar: sumar(salen, 'saldo'), por_cobrar: sumar(periodos.filter(p => p.sentido === 'entra'), 'saldo'),
      vencido: sumar(salen.filter(p => p.estado === 'vencida'), 'saldo'),
      pagado: sumar(cerradas.filter(p => p.sentido === 'sale'), 'total'), cobrado: sumar(cerradas.filter(p => p.sentido === 'entra'), 'total'),
    },
  })
})

// GET /api/facturas/sugerencias → { sugerencias: [{ puntaje, razones, periodo, movimiento }] }
router.get('/sugerencias', async (_req, res) => res.json({ sugerencias: await sugerencias() }))

// ── Plantillas ──────────────────────────────────────────────────────────────

router.get('/plantillas', async (_req, res) => res.json({ plantillas: await plantillas.listar() }))
router.post('/plantillas', async (req, res) => res.status(201).json(await plantillas.crear(req.body || {})))
// → { plantilla, periodos }: con pagos y documentos; los que faltan llevan id null y estado 'sin_registro'
router.get('/plantillas/:id', async (req, res) => res.json(await plantillas.historial(id(req))))
router.put('/plantillas/:id', async (req, res) => res.json(await plantillas.editar(id(req), req.body || {})))
router.delete('/plantillas/:id', async (req, res) => {
  await plantillas.eliminar(id(req), { conHistorial: campo.booleano(req.query.historial) })
  res.json({ ok: true })
})

/** 'AAAA-MM', 'AAAA-MM-DD' o una etiqueta corta como 'deposito'. */
function etiqueta(v) {
  const t = campo.texto(v, 'el período', { max: 20 })
  if (/^\d{4}-\d/.test(t) && !esMes(t) && !esISO(t)) throw new HttpError(400, 'El período debe ser AAAA-MM o AAAA-MM-DD')
  return t
}

// POST /api/facturas/plantillas/:id/periodos { periodo?, vence?, monto? } → el período. Sin `periodo`, el que sigue.
router.post('/plantillas/:id/periodos', async (req, res) => {
  const b = req.body || {}
  res.status(201).json(await facturas.agregarPeriodo(id(req), {
    periodo: b.periodo ? etiqueta(b.periodo) : null,
    vence: campo.fecha(b.vence, 'el vencimiento', { opcional: true }),
    monto: campo.numero(b.monto, 'el monto', { min: 0, opcional: true }),
  }))
})

// ── Períodos ────────────────────────────────────────────────────────────────

router.get('/periodos/:id', async (req, res) => res.json(await conDocumentos(await facturas.periodo(id(req)))))

// PUT /api/facturas/periodos/:id { periodo?, vence?, dop?, usd?, minimo_dop?, minimo_usd?, notas?, pagada_el? } → el período
router.put('/periodos/:id', async (req, res) => {
  const b = req.body || {}
  const cambios = {}
  if ('periodo' in b) cambios.periodo = etiqueta(b.periodo)
  if ('vence' in b) cambios.vence = campo.fecha(b.vence, 'el vencimiento')
  if ('pagada_el' in b) cambios.pagada_el = campo.fecha(b.pagada_el, 'la fecha de pago')
  if ('notas' in b) cambios.notas = campo.texto(b.notas, 'la nota', { max: 2000, opcional: true })
  for (const k of ['dop', 'usd', 'minimo_dop', 'minimo_usd']) if (k in b) cambios[k] = campo.numero(b[k], k.startsWith('minimo') ? 'el mínimo' : 'el monto', { min: 0, opcional: true })
  res.json(await conDocumentos(await facturas.editarPeriodo(id(req), cambios)))
})

router.delete('/periodos/:id', async (req, res) => {
  await facturas.eliminarPeriodo(id(req))
  res.json({ ok: true })
})

// PUT /api/facturas/periodos/:id/pagada { pagada, fecha? } → el período
router.put('/periodos/:id/pagada', async (req, res) => {
  const b = req.body || {}
  if (!('pagada' in b)) throw new HttpError(400, 'Falta pagada')
  res.json(await facturas.marcarPagada(id(req), campo.booleano(b.pagada), campo.fecha(b.fecha, 'la fecha de pago', { opcional: true })))
})

// PUT /api/facturas/periodos/:id/saltada { saltada } → el período
router.put('/periodos/:id/saltada', async (req, res) => {
  if (!('saltada' in (req.body || {}))) throw new HttpError(400, 'Falta saltada')
  res.json(await facturas.saltar(id(req), campo.booleano(req.body.saltada)))
})

// GET /api/facturas/periodos/:id/candidatos?q= → { candidatos: [{ id, fecha, concepto, monto, moneda, cuenta, libre, puntaje, razones, claro }] }
router.get('/periodos/:id/candidatos', async (req, res) => {
  res.json({ candidatos: await candidatos(id(req), campo.texto(req.query.q, 'la búsqueda', { opcional: true, max: 100 })) })
})

// POST /api/facturas/periodos/:id/pagos { movimiento_id, monto? } → el período. `monto` en la moneda del movimiento.
router.post('/periodos/:id/pagos', async (req, res) => {
  const b = req.body || {}
  res.status(201).json(await facturas.vincularPago(id(req), campo.entero(b.movimiento_id, 'el movimiento'), {
    monto: campo.numero(b.monto, 'el monto', { min: 0.01, opcional: true }) ?? undefined,
  }))
})

router.delete('/periodos/:id/pagos/:pagoId', async (req, res) => {
  res.json(await facturas.desvincularPago(id(req), id(req, 'pagoId', 'el pago')))
})

module.exports = router
