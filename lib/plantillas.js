'use strict'
/**
 * Facturas recurrentes: la plantilla de la que salen los períodos, y su historial.
 *
 * Hacia afuera la repetición es `cada` + `unidad` ('semana' | 'mes' | 'anio'). En
 * la base se guarda siempre como semanas o meses, así no hay dos formas de decir
 * "una vez al año".
 */
const db = require('../db')
const config = require('./config')
const { HttpError, campo } = require('./http')
const { r2 } = require('./dinero')
const { terminales } = require('./cuentas')
const { invalidarReglas } = require('./reglas')
const { hoy, mesDe, esISO, esMes, rangoMeses, sumarMeses, sumarDias } = require('./fechas')
const facturas = require('./facturas')
const { documentosDe } = require('./documentos')

const HORIZONTE_PROXIMO = 400 // alcanza para ver el siguiente de una anual
const UNIDADES = ['semana', 'mes', 'anio']

function repeticion(p) {
  if (p.recurrence_frequency === 'weekly') return { cada: Math.max(1, Number(p.recurrence_interval) || 1), unidad: 'semana' }
  const meses = facturas.pasoEnMeses(p)
  return meses % 12 === 0 ? { cada: meses / 12, unidad: 'anio' } : { cada: meses, unidad: 'mes' }
}

/** Lo que cuesta al mes, para poder comparar una semanal con una anual. */
function alMes(p) {
  const { cada, unidad } = repeticion(p)
  return r2((p.default_amount || 0) * ({ semana: 365.25 / 12 / 7, mes: 1, anio: 1 / 12 }[unidad] / cada))
}

const esTarjeta = p => p.provider_account_number != null || p.category_id === config.valor('rubros.pago_tarjeta')

function vestir(p, terms) {
  const cuenta = p.provider_account_number && terms.find(t => t.numero_cuenta === p.provider_account_number || t.terminal === p.provider_account_number)
  return {
    id: p.id, nombre: p.name, proveedor: p.vendor_name || null, categoria_id: p.category_id ?? null, notas: p.notes || null,
    sentido: p.tipo === 'ingreso' ? 'entra' : 'sale', clase: esTarjeta(p) ? 'tarjeta' : 'fija', tarjeta_id: cuenta?.cuenta_id ?? null,
    moneda: p.currency_code || 'DOP', monto: p.default_amount || 0, variable: !!p.is_variable_amount, al_mes: esTarjeta(p) ? null : alMes(p),
    ...repeticion(p), dia: p.due_day_of_month ?? null, ajustar_viernes: !!p.ajustar_viernes,
    ancla: [p.billing_anchor_date, esMes(p.ultimo_periodo) ? facturas.vencimiento({ ...p, ajustar_viernes: 0 }, p.ultimo_periodo) : p.ultimo_periodo, p.start_date].find(esISO) || null,
    desde: p.start_date || null, hasta: p.end_date || null,
    automatica: !!p.autopay_enabled, crear_sola: !!p.auto_create_next_bill, fuera_de_agenda: !!p.excluir_calendario, activa: !!p.is_active,
  }
}

async function listar() {
  const [lista, terms, agenda, pagos] = await Promise.all([
    facturas.plantillas(), terminales(), facturas.agenda({ dias: HORIZONTE_PROXIMO, atras: 3650 }),
    db.query('SELECT bill_template_id AS id, COUNT(*) AS n FROM tr_bill_instances GROUP BY bill_template_id'),
  ])
  const fechaHoy = hoy()
  const n = new Map(pagos.map(x => [x.id, x.n]))
  return lista.map(p => {
    const suyos = agenda.filter(a => a.plantilla_id === p.id)
    const proximo = p.is_active ? suyos.find(a => a.vence >= fechaHoy) : null
    return {
      ...vestir(p, terms), periodos: n.get(p.id) || 0, vencidas: suyos.filter(a => a.estado === 'vencida').length,
      proximo: proximo ? { id: proximo.id, periodo: proximo.periodo, vence: proximo.vence, dias: proximo.dias, dop: proximo.dop.saldo, usd: proximo.usd.saldo } : null,
    }
  }).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
}

/** Períodos que debieron existir y no tienen fila. En una pausada, solo los huecos del medio. */
function faltantes(p, periodos) {
  const etiquetas = new Set(periodos.map(x => x.periodo))
  // Si antes se repetía de otra forma, esos períodos no dicen nada de los huecos de ahora.
  const conFecha = [...etiquetas].filter(p.recurrence_frequency === 'weekly' ? esISO : esMes).sort()
  if (!conFecha.length) return []
  const [primero, ultimo] = [conFecha[0], conFecha[conFecha.length - 1]]
  // La etiqueta de una tarjeta es el mes del corte, no el del vencimiento: se comparan etiquetas.
  if (esTarjeta(p)) return rangoMeses(mesDe(primero), mesDe(ultimo)).filter(m => !etiquetas.has(m)).map(periodo => ({ periodo, vence: null }))
  const tope = p.is_active ? hoy() : ultimo.length === 7 ? `${ultimo}-31` : ultimo
  return facturas.ocurrencias({ ...p, start_date: null }, primero.length === 7 ? `${sumarMeses(primero, -1)}-28` : primero, tope)
    .filter(o => o.periodo > primero && !etiquetas.has(o.periodo))
}

/** Una plantilla con todos sus períodos, del más nuevo al más viejo, y los que faltan. */
async function historial(id) {
  const p = await facturas.plantilla(id)
  const [terms, periodos] = await Promise.all([terminales(), facturas.periodos('bi.bill_template_id = ?', [id])])
  const docs = await documentosDe(periodos)
  const sinRegistro = faltantes(p, periodos).map(o => ({ ...o, id: null, estado: 'sin_registro', pagos: [], documentos: [] }))
  const clave = x => x.vence || x.periodo
  return {
    plantilla: vestir(p, terms),
    periodos: [...periodos.map(x => ({ ...x, documentos: docs.get(x.id) || [] })), ...sinRegistro].sort((a, b) => clave(b).localeCompare(clave(a))),
  }
}

// ── Escritura ───────────────────────────────────────────────────────────────

async function leer(body = {}, actual = null) {
  const trae = k => !actual || k in body
  const set = {}
  const bool = (k, col) => { if (k in body) set[col] = campo.booleano(body[k]) ? 1 : 0 }
  if (trae('nombre')) set.name = campo.texto(body.nombre, 'el nombre', { max: 120 })
  if ('proveedor' in body) set.vendor_name = campo.texto(body.proveedor, 'a quién se le paga', { max: 120, opcional: true })
  if ('notas' in body) set.notes = campo.texto(body.notas, 'la nota', { max: 2000, opcional: true })
  if ('sentido' in body) set.tipo = campo.opcion(body.sentido, 'sentido', ['sale', 'entra']) === 'entra' ? 'ingreso' : 'gasto'
  if ('categoria_id' in body) {
    set.category_id = campo.entero(body.categoria_id, 'la categoría', { opcional: true })
    if (set.category_id && !(await db.get('SELECT id FROM tr_categorias WHERE id = ?', [set.category_id]))) throw new HttpError(400, 'Esa categoría no existe')
  }
  if ('moneda' in body) set.currency_code = campo.opcion(body.moneda, 'la moneda', ['DOP', 'USD'])
  if ('monto' in body) set.default_amount = campo.numero(body.monto, 'el monto', { min: 0, opcional: true }) ?? 0
  bool('variable', 'is_variable_amount')
  bool('automatica', 'autopay_enabled')
  bool('crear_sola', 'auto_create_next_bill')
  bool('fuera_de_agenda', 'excluir_calendario')
  bool('ajustar_viernes', 'ajustar_viernes')
  bool('activa', 'is_active')
  if ('unidad' in body || 'cada' in body) {
    const unidad = campo.opcion(body.unidad, 'la unidad', UNIDADES)
    const cada = campo.entero(body.cada, 'cada cuánto se repite', { max: 60 })
    set.recurrence_frequency = unidad === 'semana' ? 'weekly' : 'monthly'
    set.recurrence_interval = unidad === 'anio' ? cada * 12 : cada
  }
  if ('dia' in body) set.due_day_of_month = campo.entero(body.dia, 'el día de vencimiento', { max: 31, opcional: true })
  if ('ancla' in body) {
    set.billing_anchor_date = campo.fecha(body.ancla, 'el vencimiento de referencia', { opcional: true })
    if (set.billing_anchor_date && !body.dia) set.due_day_of_month = Number(set.billing_anchor_date.slice(8))
  }
  if ('desde' in body) set.start_date = campo.fecha(body.desde, 'la fecha de inicio')
  if ('hasta' in body) set.end_date = campo.fecha(body.hasta, 'la fecha de fin', { opcional: true })
  const [desde, hasta] = [set.start_date ?? actual?.start_date, 'end_date' in set ? set.end_date : actual?.end_date]
  if (desde && hasta && hasta < desde) throw new HttpError(400, 'La fecha de fin es anterior a la de inicio')

  if (body.tarjeta_id) {
    const cuenta = (await terminales()).filter(t => t.cuenta_id === campo.entero(body.tarjeta_id, 'la tarjeta'))
    if (!cuenta.length || cuenta[0].cuenta_tipo !== 'tarjeta') throw new HttpError(400, 'Esa tarjeta no existe o no tiene terminales')
    // Con este dato el estado de cuenta encuentra su factura al importarse.
    set.provider_account_number = cuenta[0].numero_cuenta || (cuenta.find(t => t.vigente) || cuenta[0]).terminal
    set.category_id = config.valor('rubros.pago_tarjeta')
    set.auto_create_next_bill = 0
    set.tipo = 'gasto'
    const otra = await db.get('SELECT name FROM tr_bill_templates WHERE provider_account_number = ? AND is_active = 1 AND id <> ?', [set.provider_account_number, actual?.id || 0])
    if (otra) throw new HttpError(409, `Esa tarjeta ya tiene su factura: ${otra.name}`)
  }
  if (!Object.keys(set).length) throw new HttpError(400, 'No hay nada que cambiar')
  return set
}

const una = async id => (await listar()).find(p => p.id === id)

async function crear(body) {
  const set = await leer(body)
  set.start_date ??= hoy()
  if (await db.get('SELECT id FROM tr_bill_templates WHERE name = ? AND is_active = 1', [set.name])) throw new HttpError(409, `Ya tienes una factura llamada "${set.name}"`)
  const r = await db.run(`INSERT INTO tr_bill_templates (${Object.keys(set).join(',')}) VALUES (${Object.keys(set).map(() => '?').join(',')})`, Object.values(set))
  await facturas.ponerAlDia(r.insertId)
  return una(r.insertId)
}

/**
 * Reactivar o cambiar cada cuánto se repite no debe crear de golpe los períodos
 * que habrían caído antes de hoy: la plantilla sigue desde hoy.
 */
function dejaAtrasos(antes, set) {
  const reactiva = set.is_active && !antes.is_active
  const otraRepeticion = ['recurrence_frequency', 'recurrence_interval', 'billing_anchor_date', 'due_day_of_month'].some(k => k in set && set[k] !== antes[k])
  if (!reactiva && !otraRepeticion) return false
  const ultimo = antes.ultimo_periodo || ''
  const desde = ultimo ? (esMes(ultimo) ? `${ultimo}-01` : ultimo) : antes.start_date
  return !!desde && facturas.ocurrencias({ ...antes, ...set }, desde, sumarDias(hoy(), -1)).some(o => o.periodo > ultimo)
}

/**
 * Al cambiar monto, día o proveedor, los períodos abiertos que seguían a la
 * plantilla la siguen; los que alguien ajustó a mano y los pagados no se tocan.
 */
async function editar(id, body) {
  const antes = await facturas.plantilla(id)
  const set = await leer(body, antes)
  if (!set.start_date && dejaAtrasos(antes, set)) {
    if (!antes.billing_anchor_date && !antes.ultimo_periodo) set.billing_anchor_date ??= antes.start_date
    set.start_date = hoy()
  }
  await db.transaction(async tx => {
    await tx.run(`UPDATE tr_bill_templates SET ${Object.keys(set).map(k => `${k} = ?`).join(', ')}, updated_at = NOW() WHERE id = ?`, [...Object.values(set), id])
    const despues = { ...antes, ...set }
    if (despues.name !== antes.name) await tx.run('UPDATE tr_bill_instances SET name_snapshot = ? WHERE bill_template_id = ?', [despues.name, id])
    if (esTarjeta(despues)) return
    const abiertos = await tx.query(`
      SELECT id, period_label, due_date, total_amount FROM tr_bill_instances bi
       WHERE bill_template_id = ? AND status = 'pending' AND source_type = 'auto' AND due_date >= ?
         AND NOT EXISTS (SELECT 1 FROM tr_bill_payment_allocations a WHERE a.bill_instance_id = bi.id)`, [id, hoy()])
    for (const a of abiertos) {
      const nueva = esMes(a.period_label) && despues.recurrence_frequency !== 'weekly' && a.due_date === facturas.vencimiento(antes, a.period_label) && facturas.vencimiento(despues, a.period_label)
      const vence = nueva && nueva >= hoy() ? nueva : a.due_date
      const monto = a.total_amount === antes.default_amount ? despues.default_amount : a.total_amount
      await tx.run('UPDATE tr_bill_instances SET due_date = ?, total_amount = ?, original_amount = ?, vendor_name_snapshot = ? WHERE id = ?',
        [vence, monto, monto, despues.vendor_name || despues.name, a.id])
    }
  })
  if (set.is_active !== 0) await facturas.ponerAlDia(id)
  return una(id)
}

/** Sin historial se borra directo. Con historial hay que pedirlo: se pierden los períodos y qué movimiento los pagó. */
async function eliminar(id, { conHistorial = false } = {}) {
  const p = await facturas.plantilla(id)
  const { n } = await db.get(`
    SELECT COUNT(*) AS n FROM tr_bill_instances bi WHERE bi.bill_template_id = ?
       AND (bi.status = 'paid' OR EXISTS (SELECT 1 FROM tr_bill_payment_allocations a WHERE a.bill_instance_id = bi.id) OR EXISTS (SELECT 1 FROM tr_files f WHERE f.bill_instance_id = bi.id))`, [id])
  if (n && !conHistorial) throw new HttpError(409, `${p.name} tiene ${n} ${n === 1 ? 'período pagado o con documentos' : 'períodos pagados o con documentos'}. Páusala para conservar el historial`)
  await db.run('DELETE FROM tr_bill_templates WHERE id = ?', [id])
  invalidarReglas()
}

module.exports = { listar, historial, crear, editar, eliminar, faltantes, repeticion }
