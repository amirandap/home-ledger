'use strict'
/**
 * Qué movimiento pagó qué factura. Puntúa cada pareja de 0 a 100:
 *
 *   hasta 50  quién es: mismo concepto que un pago anterior, o una regla que
 *             apunta a la factura (50); el proveedor en el concepto (45); parte
 *             de su nombre (hasta 25); solo el mismo rubro (10)
 *   hasta 30  el monto
 *   hasta 20  la fecha contra el vencimiento
 */
const db = require('../db')
const facturas = require('./facturas')
const { r2, cargarTasas } = require('./dinero')
const { reglasActivas, normalizarConcepto } = require('./reglas')
const { terminales } = require('./cuentas')
const { hoy, sumarDias, diasEntre, isoDeDmy, sqlISO } = require('./fechas')

const ANTES_DIAS = 31 // hasta cuánto antes de vencer se considera un pago
const DESPUES_DIAS = 60
const ATRAS_DIAS = 400 // facturas abiertas que todavía vale la pena casar
const MINIMO = 55 // por debajo de esto una pareja es casualidad: monto y fecha solos dan 50

const plano = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()

const COMO = q => `%${q.replace(/[\\%_]/g, '\\$&')}%`

const SQL_USADO = "COALESCE((SELECT SUM(CASE WHEN a.allocation_type = 'reversal' THEN -a.allocated_amount ELSE a.allocated_amount END) FROM tr_bill_payment_allocations a WHERE a.movimiento_id = m.id),0)"

/** Movimientos del banco con dinero sin asignar que cumplen `where`. Los artículos de Amazon son detalle de otro cargo. */
async function libres(where, args, orden = 'm.id DESC', limite = 5000) {
  const [filas, terms] = await Promise.all([
    db.query(`SELECT m.id, m.fecha, m.concepto, m.beneficiario, m.destino, m.monto, m.moneda, m.banco, m.categoria_id, ${SQL_USADO} AS usado
                FROM tr_movimientos m WHERE COALESCE(m.banco,'') <> 'Amazon' AND ABS(m.monto) - ${SQL_USADO} > 0.009 AND ${where} ORDER BY ${orden} LIMIT ${Number(limite)}`, args),
    terminales(),
  ])
  const cuenta = new Map(terms.map(t => [t.terminal, t.cuenta_nombre]))
  return filas.map(m => ({ ...m, iso: isoDeDmy(m.fecha), libre: r2(Math.abs(m.monto) - m.usado), cuenta: cuenta.get(m.banco) || m.banco })).filter(m => m.iso)
}

/** Lo que se sabe de cada plantilla para reconocer sus pagos. */
async function huellas(plantillaIds) {
  const out = new Map(plantillaIds.map(id => [id, { conceptos: new Set(), reglas: [] }]))
  if (!plantillaIds.length) return out
  const [previos, reglas] = await Promise.all([
    db.query(`SELECT DISTINCT bi.bill_template_id AS t, m.concepto FROM tr_bill_payment_allocations a JOIN tr_bill_instances bi ON bi.id = a.bill_instance_id
      JOIN tr_movimientos m ON m.id = a.movimiento_id WHERE bi.bill_template_id IN (${plantillaIds.map(() => '?').join(',')})`, plantillaIds),
    reglasActivas(),
  ])
  for (const p of previos) { const c = normalizarConcepto(p.concepto); if (c) out.get(p.t).conceptos.add(c) }
  for (const r of reglas) if (r.bill_template_id && r.pattern.trim()) out.get(r.bill_template_id)?.reglas.push(r.pattern.trim().toUpperCase())
  return out
}

function quienEs(p, m, huella) {
  const concepto = (m.concepto || '').toUpperCase()
  if (huella.conceptos.has(normalizarConcepto(m.concepto))) return [50, 'Mismo concepto que otros pagos']
  if (huella.reglas.some(r => concepto.includes(r))) return [50, 'Una regla lo asocia']
  // En una tarjeta el proveedor es el banco: que aparezca no dice cuál tarjeta se pagó.
  const nombres = p.clase === 'tarjeta' ? [p.nombre] : [p.proveedor, p.nombre]
  const texto = ` ${plano(`${m.concepto} ${m.beneficiario || ''} ${m.destino || ''}`)} `
  let mejor = 0
  for (const nombre of nombres.map(plano).filter(n => n.length > 2)) {
    if (texto.includes(` ${nombre} `)) return [45, 'Mismo nombre']
    const palabras = nombre.split(' ').filter(w => w.length > 3)
    if (palabras.length) mejor = Math.max(mejor, palabras.filter(w => texto.includes(` ${w} `)).length / palabras.length)
  }
  if (mejor >= 0.5) return [Math.round(25 * mejor), 'Nombre parecido']
  if (p.categoria_id && m.categoria_id === p.categoria_id) return [10, 'Mismo rubro']
  return [0, null]
}

function porMonto(p, m, tasas) {
  const enUsd = (m.moneda || 'DOP') === 'USD'
  const { valor } = tasas.tasa(m.iso.slice(0, 7))
  const deuda = enUsd ? p.usd.saldo + p.dop.saldo / valor : p.dop.saldo + p.usd.saldo * valor
  // En una tarjeta también es normal pagar solo una de las dos monedas, o el mínimo.
  const metas = [deuda, enUsd ? p.usd.saldo : p.dop.saldo, p.clase === 'tarjeta' && (enUsd ? p.usd.minimo : p.dop.minimo)].filter(x => x > 0)
  if (!metas.length) return [0, null]
  const dif = Math.min(...metas.map(x => Math.abs(m.libre - x) / x))
  if (dif < 0.01) return [30, 'Mismo monto']
  if (dif < 0.05) return [20, 'Monto casi igual']
  if (dif < 0.2) return [10, 'Monto parecido']
  return [0, null]
}

function porFecha(p, m) {
  const d = diasEntre(p.vence, m.iso)
  const puntos = Math.abs(d) <= 3 ? 20 : Math.abs(d) <= 10 ? 14 : Math.abs(d) <= 20 ? 6 : 0
  return [puntos, d === 0 ? 'El día que vence' : `${Math.abs(d)} ${Math.abs(d) === 1 ? 'día' : 'días'} ${d < 0 ? 'antes' : 'después'} de vencer`]
}

/** Función pura: { puntaje, razones }. */
function puntuar(p, m, huella, tasas) {
  const partes = [quienEs(p, m, huella), porMonto(p, m, tasas), porFecha(p, m)]
  return { puntaje: Math.min(100, partes.reduce((s, [n]) => s + n, 0)), razones: partes.map(([, r]) => r).filter(Boolean), quien: partes[0][0] }
}

const vestir = m => ({ id: m.id, fecha: m.iso, concepto: m.concepto, monto: m.monto, moneda: m.moneda || 'DOP', cuenta: m.cuenta, libre: m.libre })

/** Un movimiento por factura y una factura por movimiento, de la pareja más clara a la menos. */
async function sugerencias() {
  const fechaHoy = hoy()
  const abiertas = (await facturas.periodos("bi.status = 'pending' AND bi.due_date BETWEEN ? AND ?", [sumarDias(fechaHoy, -ATRAS_DIAS), sumarDias(fechaHoy, ANTES_DIAS)]))
    .filter(p => p.vence && !['pagada', 'cancelada', 'superada'].includes(p.estado))
  if (!abiertas.length) return []
  const [movs, huella, tasas] = await Promise.all([
    libres(`${sqlISO('m.fecha')} >= ?`, [sumarDias(abiertas[0].vence, -ANTES_DIAS)]),
    huellas([...new Set(abiertas.map(p => p.plantilla_id))]), cargarTasas(),
  ])
  const parejas = []
  for (const p of abiertas) {
    for (const m of movs) {
      const d = diasEntre(p.vence, m.iso)
      // Un estado de tarjeta no se paga antes de su corte.
      if ((m.monto > 0) !== (p.sentido === 'entra') || d < -ANTES_DIAS || d > DESPUES_DIAS || (p.emitida && m.iso < p.emitida)) continue
      const { quien, ...x } = puntuar(p, m, huella.get(p.plantilla_id), tasas)
      if (quien > 0 && x.puntaje >= MINIMO) parejas.push({ ...x, periodo: p, movimiento: vestir(m) })
    }
  }
  parejas.sort((a, b) => b.puntaje - a.puntaje || a.periodo.vence.localeCompare(b.periodo.vence))
  const usados = { p: new Set(), m: new Set() }
  return parejas.filter(x => {
    if (usados.p.has(x.periodo.id) || usados.m.has(x.movimiento.id)) return false
    usados.p.add(x.periodo.id)
    usados.m.add(x.movimiento.id)
    return true
  })
}

/** Movimientos que podrían pagar un período. Con `q` busca en todo el historial por concepto o monto. */
async function candidatos(periodoId, q = null) {
  const p = await facturas.periodo(periodoId)
  const ancla = p.vence || hoy()
  const donde = [p.sentido === 'entra' ? 'm.monto > 0' : 'm.monto < 0']
  const args = []
  if (q) {
    const n = Number(q.replace(/[^0-9.]/g, ''))
    const esMonto = /^[\sRDUS$,.0-9]+$/i.test(q) && n > 0
    donde.push(esMonto ? 'ABS(ABS(m.monto) - ?) < 1' : "(m.concepto LIKE ? OR COALESCE(m.beneficiario,'') LIKE ? OR COALESCE(m.destino,'') LIKE ?)")
    args.push(...(esMonto ? [n] : Array(3).fill(COMO(q))))
  } else {
    donde.push(`${sqlISO('m.fecha')} BETWEEN ? AND ?`)
    args.push(sumarDias(ancla, -ANTES_DIAS), sumarDias(ancla, DESPUES_DIAS))
  }
  if (p.pagos.length) { donde.push(`m.id NOT IN (${p.pagos.map(() => '?').join(',')})`); args.push(...p.pagos.map(x => x.movimiento_id)) }
  const [movs, huella, tasas] = await Promise.all([libres(donde.join(' AND '), args), huellas([p.plantilla_id]), cargarTasas()])
  const lista = movs.map(m => {
    const { quien, ...x } = puntuar({ ...p, vence: ancla }, m, huella.get(p.plantilla_id), tasas)
    return { ...vestir(m), ...x, claro: quien > 0 && x.puntaje >= MINIMO }
  })
  return lista.filter(x => q || x.puntaje >= 30).sort((a, b) => b.puntaje - a.puntaje || Math.abs(diasEntre(ancla, a.fecha)) - Math.abs(diasEntre(ancla, b.fecha))).slice(0, q ? 30 : 8)
}

module.exports = { sugerencias, candidatos, puntuar }
