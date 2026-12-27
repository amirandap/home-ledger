'use strict'
const { Router } = require('express')
const db = require('../db')
const { HttpError, campo } = require('../lib/http')
const { hoy, sumarDias } = require('../lib/fechas')
const { r2 } = require('../lib/dinero')
const { terminales, invalidarCuentas, ultimos4 } = require('../lib/cuentas')
const saldos = require('../lib/saldos')
const terms = require('../lib/terminales')

const router = Router()

const DIAS_GRAFICO = 180
const vestir = (c, ts, hijas) => ({
  id: c.id, nombre: c.nombre, tipo: c.tipo === 'tarjeta' ? 'tarjeta' : 'banco', moneda: c.moneda || 'DOP', banco_nombre: c.banco_nombre || null, numero_cuenta: c.numero_cuenta || null,
  color: c.color || null, activa: (c.activa ?? 1) === 1, parent_id: c.parent_id ?? null, hijas,
  terminales: ts.filter(t => t.cuenta_id === c.id).sort((a, b) => b.vigente - a.vigente).map(t => t.terminal),
})

async function buscar(id, tx = db) {
  const c = await tx.get('SELECT * FROM tr_cuentas WHERE id = ?', [campo.entero(id, 'cuenta')])
  if (!c) throw new HttpError(404, 'Esa cuenta no existe')
  return c
}

// GET /api/cuentas — la lista que usan los selectores de toda la app. Las archivadas van al final.
router.get('/', async (_req, res) => {
  const [filas, ts] = await Promise.all([db.query('SELECT * FROM tr_cuentas ORDER BY nombre'), terminales()])
  const cuentas = filas.map(c => vestir(c, ts, filas.filter(h => h.parent_id === c.id).length))
  res.json({ cuentas: cuentas.sort((a, b) => b.activa - a.activa) })
})

// GET /api/cuentas/saldos — cada cuenta de banco con su saldo y de qué sale.
router.get('/saldos', async (_req, res) => {
  const cuentas = await saldos.efectivo({ todas: true })
  const activas = new Set((await saldos.efectivo()).map(c => c.id))
  const suman = cuentas.filter(c => c.confiable && activas.has(c.id))
  const total = k => ({ DOP: r2(suman.reduce((s, c) => s + c[k].DOP, 0)), USD: r2(suman.reduce((s, c) => s + c[k].USD, 0)) })
  res.json({ hoy: hoy(), cuentas, total: total('saldo'), por_confirmar: total('por_confirmar') })
})

// GET /api/cuentas/tarjetas — balance al corte, pagado, consumo y disponible de cada tarjeta activa.
router.get('/tarjetas', async (_req, res) => {
  res.json({ hoy: hoy(), tarjetas: await saldos.tarjetas() })
})

// ── Terminales ──────────────────────────────────────────────────────────────

router.get('/terminales', async (_req, res) => { res.json(await terms.listar()) })

// PUT /api/cuentas/terminales { terminal, cuenta_id, vigente?, desde?, hasta? }
// Sin `vigente` la vigencia sale de los movimientos del terminal.
router.put('/terminales', async (req, res) => {
  const b = req.body || {}
  const vigencia = b.vigente === undefined ? null
    : { vigente: campo.booleano(b.vigente), desde: campo.mes(b.desde, 'desde', { opcional: true }), hasta: campo.mes(b.hasta, 'hasta', { opcional: true }) }
  res.json(await terms.asignar(campo.texto(b.terminal, 'terminal', { max: 100 }), campo.entero(b.cuenta_id, 'cuenta'), vigencia))
})

// DELETE /api/cuentas/terminales?terminal=VISA-1234 — va en la consulta porque el nombre puede llevar espacios o "/".
router.delete('/terminales', async (req, res) => {
  await terms.quitar(campo.texto(req.query.terminal, 'terminal', { max: 100 }))
  res.json({ ok: true })
})

// ── Una cuenta ──────────────────────────────────────────────────────────────

/** Los campos que vengan en el cuerpo, validados. Lo que no viene no se toca. */
function leerCuenta(b) {
  const lectores = {
    nombre: v => campo.texto(v, 'el nombre', { max: 100 }),
    tipo: v => campo.opcion(v, 'tipo', ['banco', 'tarjeta']),
    moneda: v => campo.opcion(v, 'moneda', ['DOP', 'USD']),
    banco_nombre: v => campo.texto(v, 'banco', { max: 100, opcional: true }),
    numero_cuenta: v => campo.texto(v, 'número de cuenta', { max: 50, opcional: true }),
    activa: v => (campo.booleano(v) ? 1 : 0),
    parent_id: v => campo.entero(v, 'grupo', { opcional: true }),
  }
  return Object.fromEntries(Object.keys(lectores).filter(k => b[k] !== undefined).map(k => [k, lectores[k](b[k])]))
}

async function revisarRepetida({ nombre, numero_cuenta: numero }, id = 0) {
  if (nombre && await db.get('SELECT id FROM tr_cuentas WHERE nombre = ? AND id <> ?', [nombre, id])) throw new HttpError(409, `Ya tienes una cuenta llamada ${nombre}`)
  const otra = numero && await db.get('SELECT nombre FROM tr_cuentas WHERE numero_cuenta = ? AND id <> ?', [numero, id])
  if (otra) throw new HttpError(409, `Ese número ya es de ${otra.nombre}`)
}

async function revisarGrupo(id, grupoId) {
  const padres = new Map((await db.query('SELECT id, parent_id FROM tr_cuentas')).map(c => [c.id, c.parent_id]))
  if (!padres.has(grupoId)) throw new HttpError(404, 'Ese grupo no existe')
  for (let p = grupoId, i = 0; p && i < padres.size; p = padres.get(p), i++) if (p === id) throw new HttpError(400, 'Una cuenta no puede quedar dentro de sí misma')
}

// POST /api/cuentas { nombre, tipo, moneda?, banco_nombre?, numero_cuenta?, parent_id?, terminal? }
// Toda cuenta nace con un terminal: sin él no recibiría ningún movimiento.
router.post('/', async (req, res) => {
  const b = req.body || {}
  const c = { moneda: 'DOP', ...leerCuenta({ ...b, nombre: b.nombre ?? '', tipo: b.tipo ?? '' }) }
  const terminal = campo.texto(b.terminal, 'terminal', { max: 100, opcional: true }) || (c.tipo === 'tarjeta' ? null : c.nombre)
  if (c.tipo === 'tarjeta' && !ultimos4(terminal)) throw new HttpError(400, 'Escribe la tarjeta con sus últimos 4 dígitos, como VISA-1234')
  await revisarRepetida(c)
  if (c.parent_id) await revisarGrupo(0, c.parent_id)
  const duena = (await terminales()).find(t => terms.clave(t.terminal) === terms.clave(terminal))
  if (duena) throw new HttpError(409, `${terminal} ya es de ${duena.cuenta_nombre}`)
  const { insertId } = await db.run(`INSERT INTO tr_cuentas (${Object.keys(c).join(', ')}) VALUES (${Object.keys(c).map(() => '?').join(', ')})`, Object.values(c))
  await terms.asignar(terminal, insertId)
  res.status(201).json({ id: insertId })
})

// GET /api/cuentas/:id — saldo con su evolución, o la tarjeta con todos sus cortes.
router.get('/:id', async (req, res) => {
  const c = await buscar(req.params.id)
  const [ts, hijas] = await Promise.all([terminales(), db.get('SELECT COUNT(*) AS n FROM tr_cuentas WHERE parent_id = ?', [c.id])])
  const base = { hoy: hoy(), cuenta: vestir(c, ts, hijas.n) }
  if (c.tipo === 'tarjeta') return res.json({ ...base, tarjeta: (await saldos.tarjetas({ cuentaId: c.id, historia: true }))[0] })
  const lineas = await saldos.lineasDeBanco(c.id)
  res.json({ ...base, saldo: saldos.vestirBanco(c, lineas), evolucion: c.saldo_inicial_fecha ? saldos.evolucion(c, lineas, { hasta: hoy(), dias: DIAS_GRAFICO }) : [] })
})

// PUT /api/cuentas/:id — solo cambia los campos que vienen.
router.put('/:id', async (req, res) => {
  const c = await buscar(req.params.id)
  const cambios = leerCuenta(req.body || {})
  if (!Object.keys(cambios).length) throw new HttpError(400, 'No hay nada que cambiar')
  await revisarRepetida(cambios, c.id)
  if (cambios.parent_id) await revisarGrupo(c.id, cambios.parent_id)
  const mudado = 'numero_cuenta' in cambios && c.numero_cuenta && cambios.numero_cuenta !== c.numero_cuenta
  const nuevoNumero = mudado && (cambios.numero_cuenta || (await terminales()).filter(t => t.cuenta_id === c.id).sort((a, b) => b.vigente - a.vigente)[0]?.terminal)
  if (cambios.moneda && cambios.moneda !== (c.moneda || 'DOP') && c.saldo_inicial_fecha) throw new HttpError(409, 'Quita primero el saldo inicial: está en la moneda anterior')
  await db.transaction(async tx => {
    await tx.run(`UPDATE tr_cuentas SET ${Object.keys(cambios).map(k => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(cambios), c.id])
    // El pago de la tarjeta se reconoce por este número: si no lo sigue, sus estados dejan de crear factura.
    if (nuevoNumero) await tx.run('UPDATE tr_bill_templates SET provider_account_number = ? WHERE provider_account_number = ?', [nuevoNumero, c.numero_cuenta])
  })
  invalidarCuentas()
  res.json({ ok: true })
})

// DELETE /api/cuentas/:id — solo si no tiene nada adentro. Las cuentas que agrupa pasan a su grupo de arriba.
router.delete('/:id', async (req, res) => {
  const c = await buscar(req.params.id)
  const { terminales: asignados } = await terms.listar()
  const uso = asignados.filter(t => t.cuenta_id === c.id).reduce((a, t) => ({ movimientos: a.movimientos + t.movimientos, estados: a.estados + t.estados }), { movimientos: 0, estados: 0 })
  const { n: avisos } = await db.get('SELECT COUNT(*) AS n FROM tr_avisos WHERE cuenta_id = ?', [c.id])
  if (uso.movimientos || uso.estados || avisos) {
    const tiene = [[uso.movimientos, 'movimiento'], [uso.estados, 'estado'], [avisos, 'aviso']].filter(([n]) => n).map(([n, q]) => `${n} ${q}${n === 1 ? '' : 's'}`).join(', ')
    throw new HttpError(409, `${c.nombre} tiene ${tiene}. Archívala, o pasa antes sus terminales a otra cuenta`)
  }
  await db.transaction(async tx => {
    await tx.run('UPDATE tr_cuentas SET parent_id = ? WHERE parent_id = ?', [c.parent_id ?? null, c.id])
    await tx.run('DELETE FROM tr_cuentas WHERE id = ?', [c.id])
  })
  invalidarCuentas()
  res.json({ ok: true })
})

// ── Saldo inicial ───────────────────────────────────────────────────────────

/**
 * Convierte "al terminar el día `fecha` había `monto`" en el saldo de apertura
 * que se guarda. Un día pasado abre el siguiente. Hoy no ha terminado: se guarda
 * la apertura de hoy, descontando lo de hoy que ya se conoce, para que lo que se
 * gaste después siga restando.
 */
function apertura(c, lineas, monto, fecha) {
  if (fecha > hoy()) throw new HttpError(400, 'La fecha no puede ser futura')
  if (fecha < hoy()) return { monto: r2(monto), fecha: sumarDias(fecha, 1) }
  const deHoy = saldos.calcularSaldo({ moneda: c.moneda, ancla: { monto: 0, fecha }, ...lineas })
  return { monto: r2(monto - deHoy.saldo[c.moneda === 'USD' ? 'USD' : 'DOP']), fecha }
}

async function prepararSaldo(req, origen) {
  const c = await buscar(req.params.id)
  if (c.tipo === 'tarjeta') throw new HttpError(400, 'El saldo inicial es de las cuentas de banco')
  const lineas = await saldos.lineasDeBanco(c.id)
  const quitar = origen.monto === null
  const ancla = quitar ? { monto: 0, fecha: null } : apertura(c, lineas, campo.numero(origen.monto, 'monto'), campo.fecha(origen.fecha, 'fecha'))
  return { c, lineas, ancla }
}

// GET /api/cuentas/:id/saldo?monto=&fecha= — qué pasaría si se guarda, sin guardar.
router.get('/:id/saldo', async (req, res) => {
  const { c, lineas, ancla } = await prepararSaldo(req, req.query)
  res.json({ antes: saldos.vestirBanco(c, lineas), despues: { ...saldos.calcularSaldo({ moneda: c.moneda, ancla, ...lineas }), saldo_inicial: ancla } })
})

// PUT /api/cuentas/:id/saldo { monto, fecha } — lo que había al terminar ese día. monto null lo quita.
router.put('/:id/saldo', async (req, res) => {
  const { c, lineas, ancla } = await prepararSaldo(req, req.body || {})
  await db.run('UPDATE tr_cuentas SET saldo_inicial = ?, saldo_inicial_fecha = ? WHERE id = ?', [ancla.monto, ancla.fecha, c.id])
  res.json(saldos.vestirBanco({ ...c, saldo_inicial: ancla.monto, saldo_inicial_fecha: ancla.fecha }, lineas))
})

// ── Tarjeta ─────────────────────────────────────────────────────────────────

async function guardarConfig(c, cambios) {
  if (c.tipo !== 'tarjeta') throw new HttpError(400, `${c.nombre} no es una tarjeta`)
  if (!Object.keys(cambios).length) throw new HttpError(400, 'No hay nada que cambiar')
  await db.transaction(async tx => {
    await tx.run('INSERT IGNORE INTO tr_tarjeta_config (cuenta_id, limite_rd, limite_us) VALUES (?, 0, 0)', [c.id])
    await tx.run(`UPDATE tr_tarjeta_config SET ${Object.keys(cambios).map(k => `${k} = ?`).join(', ')} WHERE cuenta_id = ?`, [...Object.values(cambios), c.id])
  })
}

// PUT /api/cuentas/:id/tarjeta { limite_rd?, limite_us?, dia_corte?, dia_pago? } — lo que no viene no se toca.
router.put('/:id/tarjeta', async (req, res) => {
  const b = req.body || {}
  const lectores = {
    limite_rd: v => campo.numero(v, 'el límite en RD$', { min: 0, opcional: true }) ?? 0,
    limite_us: v => campo.numero(v, 'el límite en US$', { min: 0, opcional: true }) ?? 0,
    dia_corte: v => campo.entero(v, 'el día de corte', { max: 31, opcional: true }),
    dia_pago: v => campo.entero(v, 'el día de pago', { max: 31, opcional: true }),
  }
  await guardarConfig(await buscar(req.params.id), Object.fromEntries(Object.keys(lectores).filter(k => b[k] !== undefined).map(k => [k, lectores[k](b[k])])))
  res.json({ ok: true })
})

// PUT /api/cuentas/:id/balance { dop?, usd? } — lo que se debe hoy, sin estado de donde leerlo.
// null lo quita. Vale hasta que llegue un estado con corte más nuevo.
router.put('/:id/balance', async (req, res) => {
  const cambios = {}
  for (const m of ['dop', 'usd']) {
    if (req.body?.[m] === undefined) continue
    const v = campo.numero(req.body[m], m, { opcional: true })
    cambios[`override_${m}`] = v
    cambios[`override_${m}_fecha`] = v === null ? null : hoy()
  }
  await guardarConfig(await buscar(req.params.id), cambios)
  res.json({ ok: true })
})

module.exports = router
