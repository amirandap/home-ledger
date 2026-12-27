'use strict'
/**
 * Facturas: plantillas recurrentes, sus períodos y los pagos vinculados.
 *
 * Un período (bill_instances) puede deber en RD$ y en US$ a la vez (tarjetas).
 * Cada moneda lleva su propio total, pagado y saldo; nunca se suman. Los pagos
 * están en la moneda del movimiento vinculado; lo que sobra en una moneda abona
 * a la otra con la tasa del mes del pago.
 *
 * Estados (calculados acá, `bill_instances.status` solo guarda decisiones manuales):
 *   pagada         marcada a mano o cubierta por pagos
 *   cancelada      el período se saltó
 *   vencida        pasó la fecha y queda saldo
 *   por_confirmar  pasó la fecha, se debita sola y no se ha visto el cargo
 *   pendiente      todavía no vence
 *   superada       estado de tarjeta con uno más nuevo: su saldo ya viene en el siguiente
 */
const db = require('../db')
const config = require('./config')
const { HttpError } = require('./http')
const { r2, cargarTasas } = require('./dinero')
const { terminales } = require('./cuentas')
const {
  hoy, mesActual, mesDe, sumarDias, sumarMeses, diasEntre, diaDelMes, isoDeDmy, esISO, esMes,
} = require('./fechas')

const RE_PERIODO = '^[0-9]{4}-(0[1-9]|1[0-2])(-[0-9]{2})?$'
const MESES_POR = { monthly: 1, quarterly: 3, yearly: 12 }

// ── Calendario de una plantilla ─────────────────────────────────────────────

function diaDeSemana(iso) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

/** Pagos de nómina: si cae sábado o domingo se adelanta al viernes. */
function ajustarAViernes(iso) {
  const dia = diaDeSemana(iso)
  return dia === 6 ? sumarDias(iso, -1) : dia === 0 ? sumarDias(iso, -2) : iso
}

/**
 * Cada cuántos meses se repite. En las filas viejas el intervalo se contaba
 * siempre en meses: 'yearly' con 12 es una vez al año, no cada doce años.
 */
function pasoEnMeses(p) {
  const base = MESES_POR[p.recurrence_frequency] || 1
  const n = Math.max(1, Number(p.recurrence_interval) || 1)
  return base > 1 && n % base === 0 ? n : base * n
}

const vencimiento = (p, mes) => {
  const dia = diaDelMes(mes, Number(p.due_day_of_month) || config.valor('facturas.dia_vencimiento'))
  return p.ajustar_viernes ? ajustarAViernes(dia) : dia
}

/**
 * Períodos de una plantilla que vencen entre dos fechas, ninguno anterior a su
 * inicio. Los que no son mensuales se alinean con `billing_anchor_date`, con el
 * último período creado (`ultimo_periodo`) o con el inicio, en ese orden. Los
 * semanales usan la fecha completa como etiqueta. Función pura.
 */
function ocurrencias(p, desde, hasta) {
  const inicio = esISO(p.start_date) ? p.start_date : null
  const fin = esISO(p.end_date) ? p.end_date : null
  const ultimo = p.ultimo_periodo || ''
  const ancla = [p.billing_anchor_date, esMes(ultimo) ? `${ultimo}-01` : ultimo, inicio].find(esISO) || null
  const out = []

  if (p.recurrence_frequency === 'weekly') {
    if (!ancla) return out
    const paso = 7 * Math.max(1, Number(p.recurrence_interval) || 1)
    const saltos = Math.ceil(diasEntre(ancla, desde) / paso)
    // Dos días de más: el que cae en fin de semana puede adelantarse hasta entrar en el rango.
    for (let f = sumarDias(ancla, saltos * paso); f <= sumarDias(hasta, 2) && out.length < 400; f = sumarDias(f, paso)) {
      const vence = p.ajustar_viernes ? ajustarAViernes(f) : f
      if (vence >= desde && vence <= hasta && (!inicio || f >= inicio) && (!fin || f <= fin)) out.push({ periodo: f, vence })
    }
    return out
  }

  const paso = pasoEnMeses(p)
  const indice = mes => { const [y, m] = mes.split('-').map(Number); return y * 12 + m }
  const base = ancla ? indice(mesDe(ancla)) : 0
  // Un mes de margen a cada lado: ajustar al viernes puede cambiar de mes.
  for (let mes = sumarMeses(mesDe(desde), -1); mes <= sumarMeses(mesDe(hasta), 1); mes = sumarMeses(mes, 1)) {
    if ((((indice(mes) - base) % paso) + paso) % paso !== 0) continue
    const vence = vencimiento(p, mes)
    const nominal = diaDelMes(mes, Number(p.due_day_of_month) || config.valor('facturas.dia_vencimiento'))
    if (vence >= desde && vence <= hasta && (!inicio || nominal >= inicio) && (!fin || nominal <= fin)) out.push({ periodo: mes, vence })
  }
  return out
}

/**
 * Plantillas con `ultimo_periodo`, el último con fecha real: se ignoran etiquetas
 * como 'deposito-1', que ordenan después de los números.
 */
const plantillas = (where = '1=1', args = []) => db.query(`
  SELECT bt.*, (SELECT MAX(bi.period_label) FROM tr_bill_instances bi WHERE bi.bill_template_id = bt.id AND bi.period_label REGEXP ?) AS ultimo_periodo
    FROM tr_bill_templates bt WHERE ${where}`, [RE_PERIODO, ...args])

async function plantilla(id) {
  const [p] = await plantillas('bt.id = ?', [id])
  if (!p) throw new HttpError(404, 'Esa factura recurrente no existe')
  return p
}

const GENERA_SOLA = 'bt.is_active = 1 AND bt.auto_create_next_bill = 1 AND bt.provider_account_number IS NULL'

async function crearPeriodo(p, { periodo, vence, monto = null, origen = 'auto' }) {
  const total = monto ?? (p.default_amount || 0)
  const r = await db.run(`
    INSERT IGNORE INTO tr_bill_instances
      (bill_template_id, period_label, due_date, original_amount, total_amount, name_snapshot, vendor_name_snapshot, source_type, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
  [p.id, periodo, vence, total, total, p.name, p.vendor_name || p.name, origen])
  return r.affectedRows ? r.insertId : null
}

/**
 * Crea un período. Sin `periodo`, el que sigue al último. Un mes suelto toma el
 * vencimiento de la plantilla; cualquier otra etiqueta ('depósito') necesita fecha.
 */
async function agregarPeriodo(plantillaId, { periodo = null, vence = null, monto = null } = {}) {
  const p = await plantilla(plantillaId)
  if (!periodo) {
    if (p.provider_account_number) throw new HttpError(400, 'Los períodos de tarjeta se crean al importar el estado de cuenta')
    const ultimo = p.ultimo_periodo
    const desde = ultimo ? (esMes(ultimo) ? `${ultimo}-01` : ultimo) : `${mesActual()}-01`
    const sig = ocurrencias(p, desde, sumarDias(desde, 31 * pasoEnMeses(p) + 400)).find(o => !ultimo || o.periodo > ultimo)
    if (!sig) throw new HttpError(409, 'No quedan períodos por crear: revisa la fecha de fin')
    periodo = sig.periodo
    vence ||= sig.vence
  }
  if (!vence) {
    if (esMes(periodo)) vence = vencimiento(p, periodo)
    else if (esISO(periodo)) vence = p.ajustar_viernes ? ajustarAViernes(periodo) : periodo
    else throw new HttpError(400, 'Indica cuándo vence')
  }
  const id = await crearPeriodo(p, { periodo, vence, monto, origen: monto === null ? 'auto' : 'manual' })
  if (!id) throw new HttpError(409, `${p.name} ya tiene el período ${periodo}`)
  return leerPeriodo(id)
}

/**
 * Pone al día las plantillas automáticas hasta el mes en curso (o solo una). Las
 * de tarjeta no: su monto llega con el estado de cuenta.
 */
async function ponerAlDia(plantillaId = null) {
  const mes = mesActual()
  const creados = []
  for (const p of await plantillas(`${GENERA_SOLA}${plantillaId ? ' AND bt.id = ?' : ''}`, plantillaId ? [plantillaId] : [])) {
    try {
      const ultimo = p.ultimo_periodo
      for (const o of ocurrencias(p, ultimo ? `${ultimo.slice(0, 7)}-01` : `${mes}-01`, diaDelMes(mes, 31))) {
        if (ultimo && o.periodo <= ultimo) continue
        if (await crearPeriodo(p, o)) creados.push(`${p.name} ${o.periodo}`)
      }
    } catch (err) {
      console.error(`[facturas] no pude generar ${p.name} (${p.id}):`, err.message)
    }
  }
  if (creados.length) console.log(`[facturas] períodos creados: ${creados.join(', ')}`)
  return creados
}

// ── Lectura ─────────────────────────────────────────────────────────────────

/** Reparte los pagos entre las dos monedas del período. */
function repartir(totales, pagos, tasas, mesRespaldo) {
  const pagado = { DOP: 0, USD: 0 }
  const convertido = { DOP: false, USD: false }
  for (const p of pagos) {
    const de = p.moneda === 'USD' ? 'USD' : 'DOP'
    const a = de === 'USD' ? 'DOP' : 'USD'
    const monto = p.allocation_type === 'reversal' ? -p.allocated_amount : p.allocated_amount
    const propio = totales[a] > 0 ? Math.min(monto, Math.max(totales[de] - pagado[de], 0)) : monto
    pagado[de] += propio
    if (monto - propio < 0.005) continue
    const { valor } = tasas.tasa(isoDeDmy(p.fecha)?.slice(0, 7) || mesRespaldo)
    pagado[a] += de === 'USD' ? (monto - propio) * valor : (monto - propio) / valor
    convertido[a] = true
  }
  return { pagado, convertido }
}

function parte(total, minimo, pagado) {
  const t = r2(total || 0)
  const pag = r2(Math.min(Math.max(pagado, 0), Math.max(t, 0)))
  return { total: t, pagado: pag, saldo: r2(Math.max(t - pag, 0)), minimo: minimo == null ? null : r2(minimo) }
}

/** Calcula montos y estado de una fila ya unida con su plantilla. Función pura. */
function interpretar(f, pagos, { fechaHoy, tasas, superada = false }) {
  const moneda = f.currency_code || 'DOP'
  const totales = { DOP: moneda === 'DOP' ? f.total_amount || 0 : 0, USD: moneda === 'USD' ? f.total_amount || 0 : f.total_amount_usd || 0 }
  // Un monto variable que nadie confirmó es una estimación: el pago dice cuánto era.
  const estimado = !!f.is_variable_amount && f.source_type === 'auto' && !f.es_tarjeta && totales[moneda] > 0
  const mesVence = esISO(f.due_date) ? mesDe(f.due_date) : mesDe(fechaHoy)
  let { pagado, convertido } = repartir(totales, pagos, tasas, mesVence)
  const abonado = pagado.DOP > 0 || pagado.USD > 0
  if (abonado && ((totales.DOP <= 0 && totales.USD <= 0) || (estimado && pagado[moneda] >= totales[moneda] * (1 - config.valor('facturas.variacion_monto'))))) {
    ({ pagado } = repartir({ DOP: 0, USD: 0 }, pagos, tasas, mesVence))
    Object.assign(totales, pagado)
    convertido = { DOP: false, USD: false }
  }
  const dop = parte(totales.DOP, moneda === 'DOP' ? f.minimum_due_amount : null, pagado.DOP)
  const usd = parte(totales.USD, moneda === 'USD' ? f.minimum_due_amount : f.minimum_due_amount_usd, pagado.USD)
  const saldada = (x, m) => x.saldo < 0.01 || (convertido[m] && x.saldo <= x.total * config.valor('facturas.tolerancia_cambio'))
  const debe = dop.total > 0 || usd.total > 0
  const cubierta = debe && saldada(dop, 'DOP') && saldada(usd, 'USD')

  let estado
  if (f.status === 'cancelled') estado = 'cancelada'
  else if (f.status === 'paid' || cubierta) estado = 'pagada'
  else if (superada) estado = 'superada'
  else if (f.due_date >= fechaHoy) estado = 'pendiente'
  else estado = f.autopay_enabled ? 'por_confirmar' : 'vencida'
  if (estado === 'pagada') for (const x of [dop, usd]) { x.pagado = x.total; x.saldo = 0 }
  const ultimoPago = pagos.map(p => isoDeDmy(p.fecha)).filter(Boolean).sort().pop()

  return {
    id: f.id, plantilla_id: f.bill_template_id, nombre: f.name_snapshot || f.name, proveedor: f.vendor_name_snapshot || f.vendor_name,
    categoria_id: f.category_id, periodo: f.period_label, emitida: f.bill_date, vence: esISO(f.due_date) ? f.due_date : null,
    dias: esISO(f.due_date) ? diasEntre(fechaHoy, f.due_date) : null,
    sentido: f.tipo === 'ingreso' ? 'entra' : 'sale',
    clase: f.es_tarjeta ? 'tarjeta' : 'fija', automatica: !!f.autopay_enabled, fuera_de_agenda: !!f.excluir_calendario,
    moneda, dop, usd, estado, parcial: !['pagada', 'cancelada'].includes(estado) && (dop.pagado > 0 || usd.pagado > 0),
    sin_monto: !debe, monto_estimado: estimado && !cubierta, estimada: false,
    pagada_el: estado === 'pagada' ? ultimoPago || f.paid_at?.slice(0, 10) || null : null,
    pagada_a_mano: f.status === 'paid', cubierta, notas: f.notes || null,
  }
}

const SQL_PERIODOS = `
  SELECT bi.*, bt.name, bt.vendor_name, bt.category_id, bt.currency_code, bt.tipo, bt.autopay_enabled, bt.excluir_calendario, bt.is_variable_amount,
         (bt.provider_account_number IS NOT NULL OR bt.category_id = ?) AS es_tarjeta
    FROM tr_bill_instances bi JOIN tr_bill_templates bt ON bt.id = bi.bill_template_id`

/** Períodos que cumplen `where` (sobre los alias bi/bt), con pagos y estado. */
async function periodos(where = '1=1', args = [], orden = 'bi.due_date, bi.id') {
  const [filas, tasas, ultimosTarjeta, terms] = await Promise.all([
    db.query(`${SQL_PERIODOS} WHERE ${where} ORDER BY ${orden}`, [config.valor('rubros.pago_tarjeta'), ...args]),
    cargarTasas(),
    db.query(`SELECT bi.bill_template_id AS id, MAX(bi.due_date) AS vence FROM tr_bill_instances bi JOIN tr_bill_templates bt ON bt.id = bi.bill_template_id
               WHERE bi.status <> 'cancelled' AND (bt.provider_account_number IS NOT NULL OR bt.category_id = ?) GROUP BY bi.bill_template_id`, [config.valor('rubros.pago_tarjeta')]),
    terminales(),
  ])
  const pagos = new Map()
  if (filas.length) {
    const ids = filas.map(f => f.id)
    const filasPago = await db.query(`
      SELECT a.id, a.bill_instance_id, a.allocated_amount, a.allocation_type, a.movimiento_id, m.moneda, m.fecha, m.concepto, m.banco, m.monto
        FROM tr_bill_payment_allocations a JOIN tr_movimientos m ON m.id = a.movimiento_id
       WHERE a.bill_instance_id IN (${ids.map(() => '?').join(',')}) ORDER BY a.id`, ids)
    for (const p of filasPago) {
      if (!pagos.has(p.bill_instance_id)) pagos.set(p.bill_instance_id, [])
      pagos.get(p.bill_instance_id).push(p)
    }
  }
  const ultimo = new Map(ultimosTarjeta.map(u => [u.id, u.vence]))
  const cuentaDe = new Map(terms.map(t => [t.terminal, t.cuenta_nombre]))
  const fechaHoy = hoy()
  return filas.map(f => {
    const suyos = pagos.get(f.id) || []
    return {
      ...interpretar(f, suyos, { fechaHoy, tasas, superada: !!f.es_tarjeta && f.due_date < (ultimo.get(f.bill_template_id) || '') }),
      pagos: suyos.map(p => ({
        id: p.id, movimiento_id: p.movimiento_id, fecha: isoDeDmy(p.fecha), concepto: p.concepto, monto: p.allocation_type === 'reversal' ? -p.allocated_amount : p.allocated_amount, moneda: p.moneda || 'DOP',
        terminal: p.banco, cuenta: cuentaDe.get(p.banco) || p.banco, monto_movimiento: Math.abs(p.monto),
      })),
    }
  })
}

async function leerPeriodo(id) {
  const [p] = await periodos('bi.id = ?', [id])
  if (!p) throw new HttpError(404, 'Esa factura no existe')
  return p
}

/** Períodos que todavía no se crearon pero se esperan hasta `hasta`. */
async function esperados(desde, hasta) {
  const lista = await plantillas(GENERA_SOLA)
  if (!lista.length) return []
  const existentes = new Set((await db.query('SELECT bill_template_id AS t, period_label AS p FROM tr_bill_instances')).map(x => `${x.t}|${x.p}`))
  const fechaHoy = hoy()
  const tasas = { tasa: () => ({ valor: 1 }) }
  return lista.flatMap(p => ocurrencias(p, desde, hasta)
    .filter(o => !existentes.has(`${p.id}|${o.periodo}`))
    .map(o => ({
      ...interpretar({
        ...p, id: null, bill_template_id: p.id, es_tarjeta: 0, notes: null,
        period_label: o.periodo, due_date: o.vence, total_amount: p.default_amount, status: 'pending', source_type: 'auto',
      }, [], { fechaHoy, tasas }),
      estimada: true, pagos: [],
    })))
}

/**
 * Lo que falta pagar o cobrar desde los vencidos recientes hasta el horizonte,
 * incluidos los períodos esperados que aún no existen.
 */
async function agenda({ dias = config.valor('inicio.horizonte_dias'), atras = config.valor('inicio.vencidos_dias') } = {}) {
  const fechaHoy = hoy()
  const hasta = sumarDias(fechaHoy, dias)
  const [reales, virtuales] = await Promise.all([
    periodos("bi.due_date BETWEEN ? AND ? AND bi.status = 'pending' AND (bt.is_active = 1 OR bi.due_date < ?)", [sumarDias(fechaHoy, -atras), hasta, fechaHoy]),
    esperados(fechaHoy, hasta),
  ])
  return [...reales.filter(p => p.vence && !['pagada', 'cancelada', 'superada'].includes(p.estado)), ...virtuales]
    .sort((a, b) => a.vence.localeCompare(b.vence) || a.nombre.localeCompare(b.nombre))
}

/** Lo que quedó pagado en un mes, por la fecha del pago. */
async function pagadasEn(mes) {
  const lista = await periodos(`bi.status <> 'cancelled' AND (bi.due_date BETWEEN ? AND ? OR bi.paid_at LIKE ? OR EXISTS (
      SELECT 1 FROM tr_bill_payment_allocations a JOIN tr_movimientos m ON m.id = a.movimiento_id WHERE a.bill_instance_id = bi.id AND m.fecha LIKE ?))`,
  [`${mes}-01`, `${mes}-31`, `${mes}%`, `%/${mes.slice(5)}/${mes.slice(0, 4)}`])
  return lista.filter(p => p.estado === 'pagada' && (p.pagada_el || p.vence || '').startsWith(mes))
    .sort((a, b) => (b.pagada_el || b.vence).localeCompare(a.pagada_el || a.vence))
}

// ── Pagos ───────────────────────────────────────────────────────────────────

/** Cuánto le falta al período según sus pagos, en la moneda `de`. Infinity si su monto no está confirmado. */
function faltaEn(p, de, valor) {
  if (p.sin_monto || p.monto_estimado) return Infinity
  const enUsd = { DOP: 1 / valor, USD: 1 }
  const enDop = { DOP: 1, USD: valor }
  const abonado = { DOP: 0, USD: 0 }
  for (const x of p.pagos) abonado[x.moneda === 'USD' ? 'USD' : 'DOP'] += x.monto
  const a = de === 'USD' ? enUsd : enDop
  return (p.dop.total - abonado.DOP) * a.DOP + (p.usd.total - abonado.USD) * a.USD
}

/**
 * Vincula un movimiento a un período. El monto va en la moneda del movimiento;
 * por defecto, lo que falta de la factura sin pasar de lo que el movimiento
 * tiene libre: así un pago puede repartirse entre varias.
 */
async function vincularPago(periodoId, movimientoId, { monto, tipo = 'payment', notas = null } = {}) {
  const per = await leerPeriodo(periodoId)
  if (per.estado === 'cancelada') throw new HttpError(400, 'Ese período está saltado')
  const tasas = await cargarTasas()
  await db.transaction(async tx => {
    // Dos pagos a la vez sobre la misma factura la cubrirían dos veces.
    await tx.get('SELECT id FROM tr_bill_instances WHERE id = ? FOR UPDATE', [periodoId])
    const { n } = await tx.get('SELECT COUNT(*) AS n FROM tr_bill_payment_allocations WHERE bill_instance_id = ?', [periodoId])
    if (n !== per.pagos.length) throw new HttpError(409, 'Los pagos de esta factura acaban de cambiar. Inténtalo de nuevo.')
    const mov = await tx.get('SELECT id, monto, moneda, fecha FROM tr_movimientos WHERE id = ? FOR UPDATE', [movimientoId])
    if (!mov) throw new HttpError(404, 'Ese movimiento no existe')
    if ((mov.monto > 0) !== (per.sentido === 'entra')) {
      throw new HttpError(400, per.sentido === 'entra' ? 'Un cobro se vincula a dinero que entra' : 'Un pago se vincula a dinero que sale')
    }
    if (per.pagos.some(x => x.movimiento_id === mov.id)) throw new HttpError(409, 'Ese movimiento ya está vinculado a esta factura')
    const { usado } = await tx.get("SELECT COALESCE(SUM(CASE WHEN allocation_type = 'reversal' THEN -allocated_amount ELSE allocated_amount END),0) AS usado FROM tr_bill_payment_allocations WHERE movimiento_id = ?", [movimientoId])
    const libre = r2(Math.abs(mov.monto) - usado)
    if (libre <= 0) throw new HttpError(409, 'Ese movimiento ya está asignado por completo')
    const falta = faltaEn(per, mov.moneda || 'DOP', tasas.tasa((isoDeDmy(mov.fecha) || hoy()).slice(0, 7)).valor)
    if (falta < 0.01) throw new HttpError(409, 'Los pagos vinculados ya cubren esta factura')
    if (monto != null && r2(monto) > libre + 0.01) throw new HttpError(400, 'El monto supera lo que queda libre del movimiento')
    await tx.run('INSERT INTO tr_bill_payment_allocations (movimiento_id, bill_instance_id, allocated_amount, allocation_type, notes) VALUES (?,?,?,?,?)',
      [movimientoId, periodoId, monto == null ? r2(Math.min(libre, falta)) : r2(monto), tipo, notas])
  })
  return leerPeriodo(periodoId)
}

async function desvincularPago(periodoId, pagoId) {
  const r = await db.run('DELETE FROM tr_bill_payment_allocations WHERE id = ? AND bill_instance_id = ?', [pagoId, periodoId])
  if (!r.affectedRows) throw new HttpError(404, 'Ese pago ya no está vinculado')
  return leerPeriodo(periodoId)
}

/**
 * Al importar un movimiento cuya regla apunta a una plantilla, lo vincula al
 * período con saldo que vence más cerca de la fecha DEL MOVIMIENTO (no de hoy:
 * importar tres meses juntos los mandaba todos al último). Máximo 45 días de
 * distancia. Devuelve el id del período, o null.
 */
async function vincularPorRegla(movimientoId, plantillaId) {
  const mov = await db.get('SELECT id, fecha, monto FROM tr_movimientos WHERE id = ?', [movimientoId])
  const fecha = mov && isoDeDmy(mov.fecha)
  if (!fecha) return null
  const abiertos = (await periodos("bi.bill_template_id = ? AND bi.status = 'pending' AND bi.due_date BETWEEN ? AND ?",
    [plantillaId, sumarDias(fecha, -45), sumarDias(fecha, 45)]))
    .filter(p => !['pagada', 'cancelada'].includes(p.estado) && (mov.monto > 0) === (p.sentido === 'entra'))
    .sort((a, b) => Math.abs(diasEntre(fecha, a.vence)) - Math.abs(diasEntre(fecha, b.vence)))
  if (!abiertos.length) return null
  await vincularPago(abiertos[0].id, movimientoId, { tipo: 'auto', notas: 'Vinculado por regla al importar' })
  return abiertos[0].id
}

// ── Cambios a mano sobre un período ─────────────────────────────────────────

async function marcarPagada(id, pagada, fecha = null) {
  const p = await leerPeriodo(id)
  if (p.estado === 'cancelada') throw new HttpError(400, 'Ese período está saltado')
  if (!pagada && p.cubierta) throw new HttpError(409, 'La cubren sus pagos vinculados: desvincula el pago para dejarla pendiente')
  await db.run('UPDATE tr_bill_instances SET status = ?, paid_at = ?, updated_at = NOW() WHERE id = ?',
    pagada ? ['paid', fecha || hoy(), id] : ['pending', null, id])
  return leerPeriodo(id)
}

/** Saltar: este mes no toca. Se conserva la fila para que el período no se vuelva a crear. */
async function saltar(id, saltada) {
  const p = await leerPeriodo(id)
  if (saltada && p.pagos.length) throw new HttpError(409, 'Tiene pagos vinculados: desvincúlalos antes de saltarla')
  if (saltada !== (p.estado === 'cancelada')) {
    await db.run('UPDATE tr_bill_instances SET status = ?, paid_at = NULL, updated_at = NOW() WHERE id = ?', [saltada ? 'cancelled' : 'pending', id])
  }
  return leerPeriodo(id)
}

/** `cambios`: { periodo, vence, dop, usd, minimo_dop, minimo_usd, notas, pagada_el }. Solo toca lo que viene. */
async function editarPeriodo(id, cambios) {
  const p = await leerPeriodo(id)
  const columnas = p.moneda === 'USD'
    ? { usd: 'total_amount', minimo_usd: 'minimum_due_amount' }
    : { dop: 'total_amount', usd: 'total_amount_usd', minimo_dop: 'minimum_due_amount', minimo_usd: 'minimum_due_amount_usd' }
  Object.assign(columnas, { periodo: 'period_label', vence: 'due_date', notas: 'notes' }, p.pagada_a_mano && { pagada_el: 'paid_at' })
  const set = {}
  for (const [k, v] of Object.entries(cambios)) if (columnas[k]) set[columnas[k]] = v
  if ('total_amount' in set) { set.total_amount ??= 0; set.source_type = 'manual' }
  if (!Object.keys(set).length) throw new HttpError(400, 'No hay nada que cambiar')
  try {
    await db.run(`UPDATE tr_bill_instances SET ${Object.keys(set).map(k => `${k} = ?`).join(', ')}, updated_at = NOW() WHERE id = ?`, [...Object.values(set), id])
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, `${p.nombre} ya tiene el período ${cambios.periodo}`)
    throw e
  }
  return leerPeriodo(id)
}

/** Borra un período. Los movimientos y los documentos quedan sueltos. */
async function eliminarPeriodo(id) {
  const p = await leerPeriodo(id)
  const t = await plantilla(p.plantilla_id)
  if (t.is_active && t.auto_create_next_bill && !t.provider_account_number && p.periodo === t.ultimo_periodo && p.periodo.slice(0, 7) <= mesActual()) {
    throw new HttpError(409, 'Se volvería a crear sola porque es el último período. Sáltala, o pausa la factura')
  }
  await db.run('DELETE FROM tr_bill_instances WHERE id = ?', [id])
  return p
}

module.exports = {
  ocurrencias, ajustarAViernes, pasoEnMeses, vencimiento, interpretar, plantillas, plantilla, periodos, periodo: leerPeriodo, esperados, agenda, pagadasEn,
  agregarPeriodo, ponerAlDia, vincularPago, desvincularPago, vincularPorRegla, marcarPagada, saltar, editarPeriodo, eliminarPeriodo,
}
