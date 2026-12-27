'use strict'
/**
 * Saldos: efectivo en cuentas de banco y deuda de tarjetas, uno por CUENTA.
 *
 * Efectivo = saldo inicial + movimientos desde esa fecha (el saldo inicial es el
 * de apertura de ese día) + avisos que ningún estado ha confirmado. Sin saldo
 * inicial la suma es de lo importado, no el saldo real: `confiable: false` y no
 * entra en los totales.
 *
 * Tarjeta = balance al corte del último estado − lo pagado después. Un balance
 * puesto a mano vale hasta que llega un estado con corte más nuevo, y lo pagado
 * y consumido se cuenta desde el día en que se puso.
 *
 * RD$ y US$ nunca se suman. Otras monedas no entran en ningún saldo.
 */
const db = require('../db')
const { r2 } = require('./dinero')
const { sqlISO, hoy, diasEntre, sumarDias } = require('./fechas')
const { terminales } = require('./cuentas')
const facturas = require('./facturas')

const FECHA = sqlISO('m.fecha')
const MONEDAS = ['DOP', 'USD']
const redondo = o => ({ DOP: r2(o.DOP), USD: r2(o.USD) })
const mayor = lista => lista.reduce((a, b) => (b > a ? b : a), '') || null

async function agruparTerminales() {
  const out = new Map()
  for (const t of await terminales()) {
    if (!out.has(t.cuenta_id)) out.set(t.cuenta_id, [])
    out.get(t.cuenta_id).push(t)
  }
  return out
}

// ── Cuentas de banco ────────────────────────────────────────────────────────

/** Movimientos de las cuentas de banco sumados por día, y sus avisos pendientes. */
async function lineasDeBanco(cuentaId = null) {
  const [dias, avisos] = await Promise.all([
    db.query(`
      SELECT bc.cuenta_id, ${FECHA} AS fecha, COALESCE(m.moneda,'DOP') AS moneda, SUM(m.monto) AS total, COUNT(*) AS n, MAX(m.file_id IS NOT NULL) AS de_estado
        FROM tr_movimientos m JOIN tr_banco_cuenta bc ON bc.banco = m.banco JOIN tr_cuentas c ON c.id = bc.cuenta_id
       WHERE c.tipo <> 'tarjeta' ${cuentaId ? 'AND c.id = ?' : ''} GROUP BY bc.cuenta_id, 2, 3`, cuentaId ? [cuentaId] : []),
    db.query(`SELECT cuenta_id, ${sqlISO('fecha')} AS fecha, COALESCE(moneda,'DOP') AS moneda, monto FROM tr_avisos
               WHERE estado = 'pendiente' AND cuenta_id IS NOT NULL ${cuentaId ? 'AND cuenta_id = ?' : ''}`, cuentaId ? [cuentaId] : []),
  ])
  return { dias, avisos }
}

const anclaDe = c => (c.saldo_inicial_fecha ? { monto: c.saldo_inicial || 0, fecha: c.saldo_inicial_fecha } : null)

/**
 * Qué movimientos y avisos entran en el saldo. Un aviso con fecha que un estado
 * ya cubrió no se suma: o es una línea que no se pudo emparejar, y contaría
 * doble, o nunca se cobró.
 */
function loQueCuenta({ ancla, dias, avisos }) {
  const desde = ancla?.fecha || ''
  const cuentan = dias.filter(d => d.fecha >= desde && MONEDAS.includes(d.moneda))
  const al = mayor(cuentan.map(d => d.fecha))
  const cubierto = mayor(cuentan.filter(d => d.de_estado).map(d => d.fecha)) || al || ''
  const enRango = avisos.filter(a => a.fecha >= desde && MONEDAS.includes(a.moneda))
  const porLlegar = enRango.filter(a => a.fecha > cubierto)
  return { cuentan, al, porLlegar, omitidos: enRango.length - porLlegar.length }
}

/**
 * Saldo de una cuenta con su desglose. Función pura.
 *
 *   ancla    { monto, fecha } | null, en la moneda de la cuenta
 *   dias     [{ fecha, moneda, total, n, de_estado }]
 *   avisos   [{ fecha, moneda, monto }] pendientes
 */
function calcularSaldo({ moneda, ancla, dias, avisos }) {
  const { cuentan, porLlegar, omitidos, al } = loQueCuenta({ ancla, dias, avisos })
  const movido = { DOP: 0, USD: 0 }
  const porConfirmar = { DOP: 0, USD: 0 }
  for (const d of cuentan) movido[d.moneda] += d.total
  for (const a of porLlegar) porConfirmar[a.moneda] += a.monto
  const saldo = { DOP: movido.DOP + porConfirmar.DOP, USD: movido.USD + porConfirmar.USD }
  saldo[moneda === 'USD' ? 'USD' : 'DOP'] += ancla?.monto || 0
  return {
    saldo: redondo(saldo), movido: redondo(movido), por_confirmar: redondo(porConfirmar),
    n_movimientos: cuentan.reduce((s, d) => s + d.n, 0), n_avisos: porLlegar.length, avisos_omitidos: omitidos, al,
  }
}

const vestirBanco = (c, lineas) => ({
  id: c.id, nombre: c.nombre, color: c.color, moneda: c.moneda || 'DOP', confiable: !!c.saldo_inicial_fecha, saldo_inicial: anclaDe(c),
  ...calcularSaldo({ moneda: c.moneda, ancla: anclaDe(c), dias: lineas.dias.filter(d => d.cuenta_id === c.id), avisos: lineas.avisos.filter(a => a.cuenta_id === c.id) }),
})

/** Saldo al cierre de cada día en la moneda de la cuenta, de los últimos `dias` o desde el saldo inicial. */
function evolucion(c, lineas, { hasta, dias }) {
  const ancla = anclaDe(c)
  const moneda = c.moneda === 'USD' ? 'USD' : 'DOP'
  const { cuentan, porLlegar } = loQueCuenta({ ancla, ...lineas })
  const porDia = new Map()
  for (const x of [...cuentan, ...porLlegar]) if (x.moneda === moneda) porDia.set(x.fecha, (porDia.get(x.fecha) || 0) + (x.total ?? x.monto))
  const desde = mayor([ancla.fecha, sumarDias(hasta, -dias)])
  let saldo = ancla.monto + [...porDia].reduce((s, [f, v]) => (f < desde ? s + v : s), 0)
  const puntos = []
  for (let f = desde; f <= hasta; f = sumarDias(f, 1)) {
    saldo += porDia.get(f) || 0
    puntos.push({ fecha: f, saldo: r2(saldo), cambio: r2(porDia.get(f) || 0) })
  }
  return puntos
}

/** Cuentas de banco en uso. `todas` agrega las archivadas y las que no tienen de dónde recibir movimientos. */
async function efectivo({ todas = false } = {}) {
  const [cuentas, lineas, porCuenta] = await Promise.all([
    db.query("SELECT * FROM tr_cuentas WHERE tipo <> 'tarjeta' ORDER BY nombre"),
    lineasDeBanco(),
    agruparTerminales(),
  ])
  return cuentas.filter(c => todas || ((c.activa ?? 1) && (porCuenta.has(c.id) || c.saldo_inicial_fecha))).map(c => vestirBanco(c, lineas))
}

// ── Tarjetas ────────────────────────────────────────────────────────────────

/** Estados de tarjeta que traen balance o vencimiento. Un CSV del mismo mes no trae ninguno y no tapa al que sí. */
const conBalance = f => f.fecha_corte && (f.balance_corte_dop !== null || f.balance_corte_usd !== null || f.fecha_limite_pago)

/**
 * Tarjetas con lo que se debe del último corte. `cuentaId` limita a una e incluye
 * las archivadas; `historia` agrega todos los cortes, del más nuevo al más viejo.
 */
async function tarjetas({ cuentaId = null, historia = false } = {}) {
  const soloUna = cuentaId ? 'AND c.id = ?' : ''
  const args = cuentaId ? [cuentaId] : []
  const [cuentas, archivos, periodos, movs, avisos, porCuenta] = await Promise.all([
    db.query(`SELECT c.*, tc.* FROM tr_cuentas c LEFT JOIN tr_tarjeta_config tc ON tc.cuenta_id = c.id WHERE c.tipo = 'tarjeta' ${soloUna} ORDER BY c.nombre`, args),
    db.query(`SELECT bc.cuenta_id, f.* FROM tr_files f JOIN tr_banco_cuenta bc ON bc.banco = f.banco JOIN tr_cuentas c ON c.id = bc.cuenta_id
               WHERE c.tipo = 'tarjeta' AND f.file_type = 'estado' ${soloUna} ORDER BY f.fecha_corte, f.id`, args),
    facturas.periodos("bi.id IN (SELECT bill_instance_id FROM tr_files WHERE file_type = 'estado' AND bill_instance_id IS NOT NULL)"),
    db.query(`SELECT bc.cuenta_id, COALESCE(m.moneda,'DOP') AS moneda, ${FECHA} AS fecha,
                     SUM(CASE WHEN m.tipo = 'transferencia' AND m.monto > 0 THEN m.monto ELSE 0 END) AS abonos, SUM(CASE WHEN m.tipo = 'gasto' THEN -m.monto ELSE 0 END) AS consumo
                FROM tr_movimientos m JOIN tr_banco_cuenta bc ON bc.banco = m.banco JOIN tr_cuentas c ON c.id = bc.cuenta_id
               WHERE c.tipo = 'tarjeta' ${soloUna} GROUP BY bc.cuenta_id, 2, 3`, args),
    db.query(`SELECT cuenta_id, COALESCE(moneda,'DOP') AS moneda, ${sqlISO('fecha')} AS fecha, -monto AS consumo FROM tr_avisos WHERE estado = 'pendiente' AND monto < 0 AND cuenta_id IS NOT NULL`),
    agruparTerminales(),
  ])
  const periodoPorId = new Map(periodos.map(p => [p.id, p]))
  const fechaHoy = hoy()

  return cuentas.filter(c => cuentaId || (c.activa ?? 1)).map(c => {
    const terms = porCuenta.get(c.id) || []
    const cortes = archivos.filter(f => f.cuenta_id === c.id && conBalance(f))
    const lineas = movs.filter(m => m.cuenta_id === c.id)
    const avisado = avisos.filter(a => a.cuenta_id === c.id)
    const sumar = (lista, moneda, campo, desde, hasta = '9999') => lista.reduce((s, x) => (x.moneda === moneda && x.fecha > desde && x.fecha <= hasta ? s + x[campo] : s), 0)

    /** Un lado (RD$ o US$) de un corte. `e` es el estado; `siguiente`, el que lo reemplazó. */
    const lado = (moneda, e, siguiente) => {
      const m = moneda.toLowerCase()
      const manual = !siguiente && c[`override_${m}`] != null && c[`override_${m}_fecha`] >= (e?.fecha_corte || '') ? c[`override_${m}_fecha`] : null
      const desde = manual || e?.fecha_corte
      const balance = r2(manual ? c[`override_${m}`] : e?.[`balance_corte_${m}`] || 0)
      const vinculado = manual ? 0 : periodoPorId.get(e?.bill_instance_id)?.[m].pagado || 0
      // El mismo pago aparece del lado del banco (vinculado) y del de la tarjeta: se toma el mayor, no la suma.
      const abonado = desde ? Math.max(vinculado, sumar(lineas, moneda, 'abonos', desde, siguiente?.fecha_corte)) : 0
      const pagado = r2(Math.min(abonado, Math.max(balance, 0)))
      return { balance, pagado, restante: r2(balance - pagado), minimo: e?.[`pago_minimo_${m}`] ?? null, abonado, desde, manual }
    }
    const actual = (moneda, e, limite) => {
      const { abonado, desde, ...l } = lado(moneda, e)
      const consumo = desde ? r2(sumar(lineas, moneda, 'consumo', desde) + sumar(avisado, moneda, 'consumo', desde)) : 0
      return { ...l, consumo_despues: consumo, limite: limite || null, disponible: limite && desde ? r2(limite - l.balance + abonado - consumo) : null, manual: !!l.manual, manual_fecha: l.manual }
    }
    const deCorte = (e, siguiente) => {
      const per = periodoPorId.get(e.bill_instance_id)
      const [dop, usd] = MONEDAS.map(m => { const l = lado(m, e, siguiente); return { balance: l.balance, pagado: l.pagado, restante: l.restante, minimo: l.minimo } })
      return { archivo_id: e.id, mes: e.fecha_corte.slice(0, 7), corte: e.fecha_corte, vence: e.fecha_limite_pago || null, periodo_id: per?.id ?? null, dop, usd }
    }

    const e = cortes[cortes.length - 1] || null
    const per = periodoPorId.get(e?.bill_instance_id)
    return {
      cuenta_id: c.id, nombre: c.nombre, color: c.color,
      terminal: (terms.find(t => t.vigente) || terms[0])?.terminal || null,
      corte: e?.fecha_corte || null, mes_estado: e?.fecha_corte.slice(0, 7) || null, archivo_id: e?.id || null,
      vence: e?.fecha_limite_pago || null, dias: e?.fecha_limite_pago ? diasEntre(fechaHoy, e.fecha_limite_pago) : null,
      dia_corte: c.dia_corte ?? null, dia_pago: c.dia_pago ?? null,
      periodo_id: per?.id ?? null, estado: per?.estado ?? null,
      dop: actual('DOP', e, c.limite_rd), usd: actual('USD', e, c.limite_us),
      ...(historia && { cortes: cortes.map((x, i) => deCorte(x, cortes[i + 1])).reverse() }),
    }
  })
}

module.exports = { efectivo, tarjetas, calcularSaldo, evolucion, lineasDeBanco, vestirBanco }
