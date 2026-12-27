'use strict'
/**
 * Estados de cuenta importados (`files` con file_type = 'estado'): qué meses hay
 * de cada cuenta, cuáles faltan, y corregir o borrar uno.
 *
 * El mes de un estado sale de sus fechas, no de `mes_estado`: hay filas viejas
 * que lo guardaron un mes antes del corte.
 */
const db = require('../db')
const ajustes = require('./config')
const { HttpError } = require('./http')
const { r2 } = require('./dinero')
const { hoy, mesDe, mesActual, sumarDias, sumarMeses, diasEntre, diaDelMes, ultimoDia, rangoMeses } = require('./fechas')
const { terminales, invalidarCuentas } = require('./cuentas')
const { reabrirHuerfanos, marcarSinLiquidar } = require('./avisos')
const facturas = require('./facturas')
const { extension } = require('./archivos')
const { soltarCargos } = require('./amazon')
const { facturaDeTarjeta } = require('./ingesta/factura-tarjeta')

const SELECT = `
  SELECT f.*, bc.cuenta_id, c.nombre AS cuenta_nombre, c.tipo AS cuenta_tipo
    FROM tr_files f LEFT JOIN tr_banco_cuenta bc ON bc.banco = f.banco LEFT JOIN tr_cuentas c ON c.id = bc.cuenta_id
   WHERE f.file_type = 'estado'`

/**
 * Meses que cubre un estado, del más viejo al más nuevo. El de una tarjeta es el
 * de su corte. Un archivo de banco puede traer varios: cuentan los que cubre al
 * menos a medias.
 */
function mesesDe(f) {
  const fin = f.fecha_corte || f.fecha_hasta
  if (f.cuenta_tipo !== 'tarjeta' && f.fecha_desde && f.fecha_hasta) {
    const cubiertos = rangoMeses(mesDe(f.fecha_desde), mesDe(f.fecha_hasta)).filter(m => {
      const desde = f.fecha_desde > `${m}-01` ? f.fecha_desde : `${m}-01`
      const ultimo = `${m}-${ultimoDia(m)}`
      return diasEntre(desde, f.fecha_hasta < ultimo ? f.fecha_hasta : ultimo) >= 14
    })
    if (cubiertos.length) return cubiertos
  }
  return fin ? [mesDe(fin)] : f.mes_estado ? [f.mes_estado] : []
}

function vestir(f) {
  const meses = mesesDe(f)
  return {
    id: f.id, nombre: f.original_file_name || f.file_name, fuente: f.tipo_fuente || null, importado: f.fecha_importacion,
    terminal: f.banco || null, numero: f.cuenta || null, cuenta_id: f.cuenta_id ?? null, cuenta: f.cuenta_nombre || (f.banco && f.banco !== 'Unknown' ? f.banco : 'Sin cuenta'), es_tarjeta: f.cuenta_tipo === 'tarjeta',
    mes: meses[meses.length - 1] || null, meses, desde: f.fecha_desde || null, hasta: f.fecha_hasta || null, corte: f.fecha_corte || null, vence: f.fecha_limite_pago || null,
    balance_dop: f.balance_corte_dop ?? null, balance_usd: f.balance_corte_usd ?? null, minimo_dop: f.pago_minimo_dop ?? null, minimo_usd: f.pago_minimo_usd ?? null,
    periodo_id: f.bill_instance_id ?? null,
  }
}

/** Cuándo debería haber llegado el estado de un mes. */
const esperadoEl = (mes, dia) => sumarDias(diaDelMes(mes, dia), ajustes.valor('estados.dias_gracia'))

/**
 * Matriz cuenta × mes. Cada celda es null (la cuenta no tenía estados todavía) o:
 *   hay       { archivos: [id], corte }
 *   espera    todavía no toca; `llega` dice cuándo
 *   atrasado  ya debió llegar
 *   falta     hay estados posteriores, o pasó demasiado
 */
async function cobertura({ hasta = mesActual(), meses: n = 12 } = {}) {
  const [filas, cuentas, config, ts] = await Promise.all([
    db.query(`${SELECT} ORDER BY f.fecha_corte, f.id`),
    db.query('SELECT * FROM tr_cuentas ORDER BY nombre'),
    db.query('SELECT * FROM tr_tarjeta_config'),
    terminales(),
  ])
  const estados = filas.map(vestir)
  const meses = rangoMeses(sumarMeses(hasta, 1 - n), hasta)
  const fechaHoy = hoy()
  const conTerminal = new Set(ts.map(t => t.cuenta_id))

  const lista = cuentas.map(c => {
    const suyos = estados.filter(e => e.cuenta_id === c.id && e.meses.length)
    const porMes = new Map()
    for (const e of suyos) for (const m of e.meses) porMes.set(m, [...(porMes.get(m) || []), e])
    const conocidos = [...porMes.keys()].sort()
    const [primero, ultimo] = [conocidos[0], conocidos[conocidos.length - 1]]
    const cortes = suyos.map(e => e.corte).filter(Boolean)
    const dia = c.tipo === 'tarjeta' ? config.find(x => x.cuenta_id === c.id)?.dia_corte || Number(cortes[cortes.length - 1]?.slice(8)) || 31 : 31
    const celda = mes => {
      const hay = porMes.get(mes)
      // El que trae balance primero; un CSV del mismo mes es respaldo.
      if (hay) return { estado: 'hay', archivos: hay.map(e => e.id).sort((a, b) => b - a), principal: (hay.find(e => e.balance_dop !== null || e.balance_usd !== null) || hay[hay.length - 1]).id, corte: hay[hay.length - 1].corte }
      if (!primero || mes < primero || (mes > ultimo && !(c.activa ?? 1))) return null
      const llega = esperadoEl(mes, dia)
      if (mes < ultimo || diasEntre(llega, fechaHoy) > ajustes.valor('estados.dias_faltante')) return { estado: 'falta' }
      return { estado: fechaHoy > llega ? 'atrasado' : 'espera', llega }
    }
    return { id: c.id, nombre: c.nombre, es_tarjeta: c.tipo === 'tarjeta', activa: (c.activa ?? 1) === 1, n: suyos.length, celdas: meses.map(celda) }
  }).filter(c => c.n || (c.activa && conTerminal.has(c.id)))

  return {
    meses, hoy_mes: mesActual(), cuentas: lista.sort((a, b) => b.activa - a.activa || a.es_tarjeta - b.es_tarjeta),
    primero: estados.flatMap(e => e.meses).sort()[0] || null,
    sin_ubicar: estados.filter(e => !e.cuenta_id || !e.meses.length),
  }
}

async function leer(id) {
  const f = await db.get(`${SELECT} AND f.id = ?`, [id])
  if (!f) throw new HttpError(404, 'Ese estado no existe')
  return f
}

async function detalle(id) {
  const f = await leer(id)
  const e = vestir(f)
  const [totales, avisos, periodo, hermanos] = await Promise.all([
    db.query(`SELECT COALESCE(moneda,'DOP') AS moneda, COUNT(*) AS n, SUM(CASE WHEN monto > 0 THEN monto ELSE 0 END) AS entra, -SUM(CASE WHEN monto < 0 THEN monto ELSE 0 END) AS sale
                FROM tr_movimientos WHERE file_id = ? GROUP BY 1`, [id]),
    db.get('SELECT COUNT(*) AS n FROM tr_avisos a JOIN tr_movimientos m ON m.id = a.movimiento_id WHERE m.file_id = ?', [id]),
    e.periodo_id ? facturas.periodo(e.periodo_id) : null,
    e.cuenta_id ? db.query(`${SELECT} AND bc.cuenta_id = ?`, [e.cuenta_id]) : [],
  ])
  const vecinos = hermanos.map(vestir).filter(x => x.mes && e.mes).sort((a, b) => a.mes.localeCompare(b.mes) || a.id - b.id)
  const i = vecinos.findIndex(x => x.id === e.id)
  const vecino = x => (x ? { id: x.id, mes: x.mes } : null)
  return {
    ...e, avisos: avisos.n,
    archivo: extension(f.ruta) || null,
    movimientos: totales.reduce((s, t) => s + t.n, 0), leidas: f.tx_count || 0,
    totales: totales.map(t => ({ moneda: t.moneda, n: t.n, entra: r2(t.entra), sale: r2(t.sale) })),
    factura: periodo && { id: periodo.id, nombre: periodo.nombre, estado: periodo.estado, pagos: periodo.pagos.length },
    mismo_mes: vecinos.filter(x => x.id !== e.id && x.mes === e.mes).map(x => ({ id: x.id, nombre: x.nombre, fuente: x.fuente })),
    anterior: i > 0 ? vecino(vecinos[i - 1]) : null, siguiente: i >= 0 ? vecino(vecinos[i + 1]) : null,
  }
}

const COLUMNAS = {
  terminal: 'banco', desde: 'fecha_desde', hasta: 'fecha_hasta', corte: 'fecha_corte', vence: 'fecha_limite_pago',
  balance_dop: 'balance_corte_dop', balance_usd: 'balance_corte_usd', minimo_dop: 'pago_minimo_dop', minimo_usd: 'pago_minimo_usd',
}

/**
 * Corrige lo que se leyó mal. Solo toca lo que viene en `cambios`. Mueve también
 * lo que depende de ello: sus movimientos si cambia el terminal, y la factura de
 * la tarjeta si cambian el corte, el vencimiento o los montos.
 */
async function editar(id, cambios) {
  const f = await leer(id)
  const set = Object.fromEntries(Object.entries(cambios).filter(([k]) => COLUMNAS[k]).map(([k, v]) => [COLUMNAS[k], v]))
  if (!Object.keys(set).length) throw new HttpError(400, 'No hay nada que cambiar')
  const nuevo = { ...f, ...set }
  if (nuevo.fecha_desde && nuevo.fecha_hasta && nuevo.fecha_desde > nuevo.fecha_hasta) throw new HttpError(400, 'El período termina antes de empezar')
  if (nuevo.fecha_corte && nuevo.fecha_limite_pago && nuevo.fecha_limite_pago < nuevo.fecha_corte) throw new HttpError(400, 'El pago no puede vencer antes del corte')

  const todos = await terminales()
  const cuenta = todos.find(t => t.terminal === nuevo.banco)
  if ('banco' in set && !cuenta) throw new HttpError(400, `${nuevo.banco} no está asignado a ninguna cuenta`)
  set.mes_estado = mesesDe({ ...nuevo, cuenta_tipo: cuenta?.cuenta_tipo }).pop() || null

  await db.transaction(async tx => {
    await tx.run(`UPDATE tr_files SET ${Object.keys(set).map(k => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(set), id])
    if ('banco' in set && set.banco !== f.banco) {
      try {
        await tx.run('UPDATE tr_movimientos SET banco = ? WHERE file_id = ?', [set.banco, id])
      } catch (e) {
        if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, `${set.banco} ya tiene algunos de estos movimientos: parece el mismo estado importado dos veces`)
        throw e
      }
    }
    const de = todos.find(t => t.terminal === f.banco)
    const cambiaCuenta = !!de && !!cuenta && de.cuenta_id !== cuenta.cuenta_id
    if (cambiaCuenta && f.bill_instance_id) {
      if (await tx.get('SELECT id FROM tr_bill_payment_allocations WHERE bill_instance_id = ? LIMIT 1', [f.bill_instance_id])) {
        throw new HttpError(409, `La factura de este estado ya tiene pagos de ${de.cuenta_nombre}. Desvincúlalos en Pagos antes de cambiarlo de cuenta.`)
      }
      await tx.run('UPDATE tr_files SET bill_instance_id = NULL, bill_template_id = NULL WHERE id = ?', [id])
      await borrarFacturaSola(tx, f.bill_instance_id)
    }
    if (f.bill_instance_id && !cambiaCuenta) await sincronizarFactura(tx, { ...nuevo, mes_estado: set.mes_estado })
    else if (cuenta?.cuenta_tipo === 'tarjeta') {
      const propios = todos.filter(t => t.cuenta_id === cuenta.cuenta_id).map(t => t.terminal)
      // Si cambió de cuenta, el número que trae el archivo es el de la anterior.
      await crearFactura(tx, nuevo, cambiaCuenta ? [cuenta.numero_cuenta, ...propios] : [f.cuenta, ...propios])
    }
    // Un balance puesto a mano tapa al del estado: si se corrige el estado, ya no hace falta.
    const config = cuenta && await tx.get('SELECT * FROM tr_tarjeta_config WHERE cuenta_id = ?', [cuenta.cuenta_id])
    for (const m of ['dop', 'usd']) {
      if (`balance_corte_${m}` in set && config?.[`override_${m}`] != null) await tx.run(`UPDATE tr_tarjeta_config SET override_${m} = NULL, override_${m}_fecha = NULL WHERE cuenta_id = ?`, [cuenta.cuenta_id])
    }
  })
  invalidarCuentas()
  return detalle(id)
}

/** Con el corte, el vencimiento o la cuenta mal leídos, la ingesta no pudo crear la factura de esa tarjeta. */
const crearFactura = (tx, f, numeros) => facturaDeTarjeta(tx, {
  numeros: numeros.filter(Boolean), banco: f.banco, fechaCorte: f.fecha_corte, archivoId: f.id,
  facturacion: { balanceCorteDop: f.balance_corte_dop, balanceCorteUsd: f.balance_corte_usd, pagoMinimoDop: f.pago_minimo_dop, pagoMinimoUsd: f.pago_minimo_usd, fechaLimitePago: f.fecha_limite_pago },
})

/** Borra la factura que creó un estado, salvo que tenga pagos o que otro archivo la respalde. */
const borrarFacturaSola = async (tx, id) => (await tx.run(`
  DELETE FROM tr_bill_instances WHERE id = ? AND status = 'pending'
     AND NOT EXISTS (SELECT 1 FROM tr_bill_payment_allocations a WHERE a.bill_instance_id = tr_bill_instances.id)
     AND NOT EXISTS (SELECT 1 FROM tr_files x WHERE x.bill_instance_id = tr_bill_instances.id)`, [id])).affectedRows

/** La factura de una tarjeta es copia de su estado: mismo mes, fechas y montos. */
async function sincronizarFactura(tx, f) {
  const usd = f.balance_corte_usd > 0 ? f.balance_corte_usd : null
  const minUsd = f.pago_minimo_usd > 0 ? f.pago_minimo_usd : null
  const set = {
    period_label: f.mes_estado, bill_date: f.fecha_corte, due_date: f.fecha_limite_pago, original_amount: f.balance_corte_dop ?? 0, total_amount: f.balance_corte_dop ?? 0, statement_balance_amount: f.balance_corte_dop ?? 0,
    minimum_due_amount: f.pago_minimo_dop, total_amount_usd: usd, statement_balance_amount_usd: usd, minimum_due_amount_usd: minUsd,
  }
  for (const k of ['period_label', 'due_date']) if (!set[k]) delete set[k] // no admiten vacío
  try {
    await tx.run(`UPDATE tr_bill_instances SET ${Object.keys(set).map(k => `${k} = ?`).join(', ')}, updated_at = NOW() WHERE id = ?`, [...Object.values(set), f.bill_instance_id])
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, `Ya hay una factura de esa tarjeta para ${f.mes_estado}`)
    throw e
  }
}

/**
 * Borra un estado. Con `movimientos` se van también sus líneas: los pagos que
 * cubrían quedan sin cubrir y los avisos que habían confirmado vuelven a pendiente.
 * Sin ellos, quedan sueltas y siguen contando.
 *
 * La factura de la tarjeta se va con el estado que la creó, salvo que ya tenga
 * pagos o que otro archivo del mismo mes la respalde.
 */
async function eliminar(id, { movimientos = false } = {}) {
  const f = await leer(id)
  const r = await db.transaction(async tx => {
    let borrados = 0
    let avisos = 0
    if (movimientos) {
      await tx.run('UPDATE tr_email_messages e JOIN tr_movimientos m ON m.id = e.movimiento_id SET e.movimiento_id = NULL WHERE m.file_id = ?', [id])
      await soltarCargos(tx, 'm.file_id = ?', [id])
      borrados = (await tx.run('DELETE FROM tr_movimientos WHERE file_id = ?', [id])).affectedRows
      avisos = await reabrirHuerfanos(tx)
    }
    // Con su message_id puesto, reenviar el mismo correo respondería "duplicado" y no se importaría.
    await tx.run("UPDATE tr_email_messages SET estado_id = NULL, message_id = NULL, status = 'skipped', error = 'El estado se borró en la app' WHERE estado_id = ?", [id])
    await tx.run('DELETE FROM tr_files WHERE id = ?', [id])
    const factura = f.bill_instance_id && await borrarFacturaSola(tx, f.bill_instance_id)
    return { movimientos: borrados, avisos, factura: !!factura }
  })
  if (r.avisos) await marcarSinLiquidar()
  return r
}

module.exports = { mesesDe, cobertura, detalle, editar, eliminar }
