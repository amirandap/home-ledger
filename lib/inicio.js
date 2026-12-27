'use strict'
/**
 * Datos de la pantalla de Inicio. Responde, en este orden:
 *   1. ¿me alcanza?       efectivo de hoy contra lo comprometido, día a día
 *   2. ¿qué pago y cuándo?
 *   3. ¿cómo voy este mes?
 *   4. ¿qué tengo que atender?
 */
const db = require('../db')
const config = require('./config')
const { r2, cargarTasas } = require('./dinero')
const { hoy, mesActual, sumarDias, sumarMeses, diasEntre, diaDelMes, mesDe, sqlMes } = require('./fechas')
const facturas = require('./facturas')
const saldos = require('./saldos')
const finanzas = require('./finanzas')

const yaSalio = i => i.estado === 'por_confirmar' && !i.falta_en_saldo

/**
 * Proyecta el saldo en RD$ día a día. Lo vencido entra hoy. Un pago en US$ sale
 * primero del efectivo en US$ y lo que falte se cubre con RD$ a la tasa dada.
 * Lo que se debita solo y ya pasó su fecha no se resta: lo normal es que el cargo
 * ya esté en el saldo, salvo que venciera después de la última línea que se conoce
 * del banco (`falta_en_saldo`). Función pura.
 */
function proyectar({ efectivo, items, tasaUsd, fechaHoy, dias, colchon = 0 }) {
  let dop = efectivo.DOP
  let usd = efectivo.USD
  const porFecha = new Map()
  for (const it of items) {
    if (yaSalio(it)) continue
    const f = it.vence < fechaHoy ? fechaHoy : it.vence
    if (!porFecha.has(f)) porFecha.set(f, [])
    porFecha.get(f).push(it)
  }
  const puntos = []
  let descubierto = null
  let minimo = { saldo: r2(dop), fecha: fechaHoy }
  for (let i = 0; i <= dias; i++) {
    const fecha = sumarDias(fechaHoy, i)
    let entra = 0
    let sale = 0
    // Las entradas del día primero: un cobro el mismo día alcanza para pagar.
    const delDia = [...(porFecha.get(fecha) || [])].sort((a, b) => (a.sentido === 'entra' ? 0 : 1) - (b.sentido === 'entra' ? 0 : 1))
    for (const it of delDia) {
      if (it.sentido === 'entra') {
        dop += it.dop.saldo
        usd += it.usd.saldo
        entra += it.dop.saldo + it.usd.saldo * tasaUsd
        continue
      }
      const deUsd = Math.min(Math.max(usd, 0), it.usd.saldo)
      usd -= deUsd
      dop -= it.dop.saldo + (it.usd.saldo - deUsd) * tasaUsd
      sale += it.dop.saldo + it.usd.saldo * tasaUsd
      if (!descubierto && dop < colchon - 0.005) descubierto = { fecha, nombre: it.nombre, id: it.id, plantilla_id: it.plantilla_id }
    }
    if (dop < minimo.saldo - 0.005) minimo = { saldo: r2(dop), fecha }
    puntos.push({ fecha, entra: r2(entra), sale: r2(sale), saldo: r2(dop) })
  }
  return {
    dias: puntos, minimo, final: { saldo: r2(dop), usd: r2(usd), fecha: sumarDias(fechaHoy, dias) },
    colchon, alcanza: minimo.saldo >= colchon - 0.005, faltante: r2(Math.max(colchon - minimo.saldo, 0)), descubierto,
  }
}

const sumarSaldos = items => items.reduce((a, x) => ({ dop: r2(a.dop + x.dop.saldo), usd: r2(a.usd + x.usd.saldo), n: a.n + 1 }), { dop: 0, usd: 0, n: 0 })

const plural = (n, uno, varios) => `${n.toLocaleString('es-DO')} ${n === 1 ? uno : varios}`

/** Lo que hay que atender, con el enlace a la pantalla donde se resuelve. */
async function atencion({ cuentas, tarjetas }) {
  const mes = mesActual()
  const desdeRevision = sumarMeses(mes, -2)
  const [correo, pend, avisos, huerfanos, ingestaMal, tasas] = await Promise.all([
    db.get("SELECT MAX(COALESCE(received_at, created_at)) AS ultimo, TIMESTAMPDIFF(HOUR, MAX(COALESCE(received_at, created_at)), UTC_TIMESTAMP()) AS horas FROM tr_email_messages"),
    db.get(`SELECT SUM(m.tipo = 'gasto' AND m.categoria_id IS NULL) AS sin_categoria, SUM(COALESCE(m.tipo,'') NOT IN ('gasto','ingreso','nomina','transferencia')) AS sin_tipo
              FROM tr_movimientos m WHERE ${sqlMes('m.fecha')} >= ?`, [desdeRevision]),
    db.get("SELECT SUM(estado = 'divergente') AS divergentes, SUM(estado = 'sin_liquidar') AS sin_liquidar FROM tr_avisos"),
    db.query(`SELECT m.banco, COUNT(*) AS n FROM tr_movimientos m LEFT JOIN tr_banco_cuenta bc ON bc.banco = m.banco
               WHERE bc.banco IS NULL AND COALESCE(m.banco,'') NOT IN ('', 'Amazon') AND ${sqlMes('m.fecha')} >= ? GROUP BY m.banco`, [sumarMeses(mes, -12)]),
    db.get("SELECT COUNT(*) AS n FROM tr_email_messages WHERE status = 'error' AND created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 7 DAY)"),
    cargarTasas(),
  ])
  const out = []
  const poner = (clave, nivel, titulo, detalle, href) => out.push({ clave, nivel, titulo, detalle, href })

  if (correo?.ultimo && correo.horas >= config.valor('alertas.correo_horas')) {
    const critico = correo.horas >= config.valor('alertas.correo_horas_critico')
    const flujo = config.valor('ingesta.flujo_nombre')
    poner('correos', critico ? 'critico' : 'aviso', `Hace ${correo.horas >= 48 ? plural(Math.floor(correo.horas / 24), 'día', 'días') : plural(correo.horas, 'hora', 'horas')} que no entran correos del banco`,
      `Los consumos recientes pueden faltar.${flujo ? ` Revisa el flujo "${flujo}" en n8n.` : ''}`, '/sistema?tab=correos')
  }
  const sinAncla = cuentas.filter(c => !c.confiable)
  if (sinAncla.length) poner('ancla', 'aviso', `${plural(sinAncla.length, 'cuenta sin', 'cuentas sin')} saldo inicial`, `${sinAncla.map(c => c.nombre).join(', ')}: no se ${sinAncla.length === 1 ? 'cuenta' : 'cuentan'} en el efectivo.`, '/cuentas')
  for (const t of tarjetas) {
    if (!t.corte) continue
    // Sin factura, lo que se debe no sale en Pagos ni en la proyección.
    if (!t.periodo_id && (t.dop.restante > 0.005 || t.usd.restante > 0.005)) {
      if (!t.vence) poner(`vence-${t.cuenta_id}`, 'critico', `Falta la fecha de pago de ${t.nombre}`, 'Su estado no la trae y lo que debes no está en la proyección. Escríbela en el estado.', '/cuentas?tab=estados')
      else poner(`pago-${t.cuenta_id}`, 'critico', `${t.nombre} no tiene pago recurrente`, 'Lo que debes no está en la proyección. Créalo con el número de la tarjeta y guarda de nuevo su estado.', '/pagos?tab=recurrentes')
    }
    const atraso = diasEntre(diaDelMes(sumarMeses(mesDe(t.corte), 1), Number(t.corte.slice(8))), hoy()) - config.valor('estados.dias_gracia')
    if (atraso > 0) poner(`estado-${t.cuenta_id}`, atraso > config.valor('estados.dias_faltante') ? 'critico' : 'aviso', `Falta el estado de ${t.nombre}`, `El último corte es del ${t.corte.split('-').reverse().join('/')}.`, '/cuentas?tab=estados')
  }
  const n = k => Number(k) || 0
  if (n(pend.sin_categoria)) poner('categoria', 'info', `${plural(n(pend.sin_categoria), 'gasto sin', 'gastos sin')} categoría`, 'De los últimos tres meses.', '/movimientos?vista=sin-categoria')
  if (n(pend.sin_tipo)) poner('tipo', 'aviso', `${plural(n(pend.sin_tipo), 'movimiento sin', 'movimientos sin')} tipo`, 'No cuentan ni como gasto ni como ingreso.', '/movimientos?vista=sin-tipo')
  if (n(avisos.divergentes)) poner('divergentes', 'aviso', `${plural(n(avisos.divergentes), 'aviso con monto distinto', 'avisos con monto distinto')} al del estado`, 'Confirma si la diferencia es correcta.', '/sistema?tab=conciliacion&estado=divergente')
  if (huerfanos.length) poner('terminales', 'aviso', `${plural(huerfanos.length, 'terminal sin', 'terminales sin')} cuenta asignada`, `${huerfanos.map(h => h.banco).slice(0, 3).join(', ')}: sus movimientos no entran en ningún saldo.`, '/cuentas?tab=terminales')
  if (n(ingestaMal.n)) poner('correos-error', 'aviso', `${plural(n(ingestaMal.n), 'correo falló', 'correos fallaron')} al importarse`, 'En los últimos siete días.', '/sistema?tab=correos&estado=error')
  if (tasas.tasa(mes).estimada) poner('tasa', 'info', 'Falta la tasa del dólar de este mes', `Se usa ${tasas.tasa(mes).valor.toFixed(2)} como estimado.`, '/sistema?tab=tasas')
  const orden = { critico: 0, aviso: 1, info: 2 }
  return out.sort((a, b) => orden[a.nivel] - orden[b.nivel])
}

async function inicio({ dias } = {}) {
  const horizonte = dias || config.valor('inicio.horizonte_dias')
  const atras = config.valor('inicio.vencidos_dias')
  const fechaHoy = hoy()
  const mes = mesActual()
  const [cuentas, tarjetas, agenda, tasas, resumen, ritmo, viejas] = await Promise.all([
    saldos.efectivo(), saldos.tarjetas(), facturas.agenda({ dias: horizonte, atras }), cargarTasas(),
    finanzas.resumen(mes), finanzas.ritmo(mes),
    db.get("SELECT COUNT(*) AS n FROM tr_bill_instances bi JOIN tr_bill_templates bt ON bt.id = bi.bill_template_id WHERE bi.status = 'pending' AND bi.due_date < ? AND bt.provider_account_number IS NULL AND NOT EXISTS (SELECT 1 FROM tr_bill_payment_allocations a WHERE a.bill_instance_id = bi.id)", [sumarDias(fechaHoy, -atras)]),
  ])
  const tasa = tasas.tasa(mes)
  const confiables = cuentas.filter(c => c.confiable)
  const efectivo = {
    DOP: r2(confiables.reduce((a, c) => a + c.saldo.DOP, 0)),
    USD: r2(confiables.reduce((a, c) => a + c.saldo.USD, 0)),
  }

  // La tarjeta que ya se pagó en parte se proyecta por lo que falta según su cuenta, no según la factura.
  const restante = new Map(tarjetas.filter(t => t.periodo_id).map(t => [t.periodo_id, t]))
  const alDia = confiables.map(c => c.al).filter(Boolean).sort().pop()
  const items = agenda.map(crudo => {
    const i = crudo.estado === 'por_confirmar' && alDia && crudo.vence > alDia ? { ...crudo, falta_en_saldo: true } : crudo
    const t = restante.get(i.id)
    if (!t) return i
    return { ...i, cuenta_id: t.cuenta_id, dop: { ...i.dop, saldo: Math.max(t.dop.restante, 0), pagado: t.dop.pagado }, usd: { ...i.usd, saldo: Math.max(t.usd.restante, 0), pagado: t.usd.pagado } }
  }).filter(i => i.sin_monto || i.dop.saldo > 0.005 || i.usd.saldo > 0.005)

  const proyeccion = proyectar({ efectivo, items, tasaUsd: tasa.valor, fechaHoy, dias: horizonte, colchon: config.valor('inicio.colchon_minimo') })
  const visibles = items.filter(i => !i.fuera_de_agenda)
  const salen = visibles.filter(i => i.sentido === 'sale')
  const enSemana = sumarDias(fechaHoy, 7)
  const ocultos = items.filter(i => i.fuera_de_agenda && i.sentido === 'sale' && !yaSalio(i))

  return {
    hoy: fechaHoy, horizonte, tasa: { usd_dop: tasa.valor, mes: tasa.mes, estimada: tasa.estimada },
    efectivo: { ...efectivo, cuentas, al: confiables.map(c => c.al).filter(Boolean).sort()[0] || null, sin_saldo_inicial: cuentas.length - confiables.length },
    proyeccion,
    pagos: {
      items: visibles,
      vencido: sumarSaldos(salen.filter(i => i.estado === 'vencida')),
      semana: sumarSaldos(salen.filter(i => i.estado === 'pendiente' && i.vence <= enSemana)),
      horizonte: sumarSaldos(salen.filter(i => !yaSalio(i))),
      entradas: sumarSaldos(visibles.filter(i => i.sentido === 'entra')),
      debitos_ocultos: sumarSaldos(ocultos),
      vencidas_viejas: Number(viejas.n) || 0,
    },
    tarjetas,
    mes: { ...resumen, ritmo },
    atencion: await atencion({ cuentas, tarjetas }),
  }
}

module.exports = { inicio, proyectar }
