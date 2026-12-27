'use strict'
/**
 * Libro contable: la única definición de ingreso, gasto y neto.
 *
 *   ingreso = Σ montos de tipo 'ingreso' o 'nomina', con su signo
 *   gasto   = −Σ montos de tipo 'gasto', con su signo (una devolución resta)
 *   neto    = ingreso − gasto
 *   ahorro  = neto / ingreso, o null si no hubo ingreso
 *
 * 'transferencia' queda fuera: mover dinero entre cuentas propias o pagar una
 * tarjeta no es gasto; el gasto ya contó el día de la compra. Todo se expresa en
 * RD$ con lib/dinero.js. Otras monedas se cuentan en `calidad.sin_convertir`.
 *
 * El mes en curso viene con `parcial: true` y no entra en ningún promedio.
 *
 * Los avisos pendientes NO entran en ningún total. Van aparte como `por_confirmar`
 * porque el consumo de tarjeta llega al estado hasta un mes después: sin ellos el
 * mes en curso siempre parecería mejor de lo que va.
 *
 * Los reportes que se arman con esto están en lib/analisis.js y lib/presupuesto.js.
 */
const db = require('../db')
const config = require('./config')
const { r2, pct, cargarTasas } = require('./dinero')
const { hoy, mesActual, sumarMeses, rangoMeses, ultimoDia, isoDeDmy, sqlMes } = require('./fechas')
const { JOIN_CUENTA, SQL_CUENTA } = require('./cuentas')

const MES = sqlMes('m.fecha')
const DIA = 'CAST(substr(m.fecha,1,2) AS UNSIGNED)'
const COMERCIO = "COALESCE(NULLIF(m.concepto_norm,''), m.concepto)"
const CONTABLE = "m.tipo IN ('gasto','ingreso','nomina')"
const CON_FECHA = "m.fecha LIKE '__/__/____'" // las viejas sin fecha darían un mes vacío

/** id de categoría → { rubro, sub } con el árbol ya resuelto. */
async function arbolCategorias() {
  const filas = await db.query('SELECT id, nombre, parent_id, color, icono FROM tr_categorias')
  const porId = new Map(filas.map(c => [c.id, c]))
  const raizDe = c => {
    let r = c
    for (let i = 0; i < 5 && r.parent_id && porId.has(r.parent_id); i++) r = porId.get(r.parent_id)
    return r
  }
  return { porId, rubroDe: id => { const c = porId.get(id); return c ? raizDe(c) : null } }
}

/** Totales por mes, tipo, moneda y categoría. `hastaDia` recorta cada mes a sus primeros N días. */
async function agregados(desde, hasta, { hastaDia } = {}) {
  return db.query(`
    SELECT ${MES} AS mes, m.tipo, COALESCE(m.moneda,'DOP') AS moneda, m.categoria_id,
           COUNT(*) AS n, SUM(m.monto) AS total,
           SUM(CASE WHEN m.tipo = 'gasto' AND m.monto > 0 THEN m.monto ELSE 0 END) AS devuelto
      FROM tr_movimientos m
     WHERE ${CONTABLE} AND ${MES} BETWEEN ? AND ? ${hastaDia ? `AND ${DIA} <= ?` : ''}
     GROUP BY mes, m.tipo, moneda, m.categoria_id`, hastaDia ? [desde, hasta, hastaDia] : [desde, hasta])
}

/**
 * Gastos que el banco avisó y todavía no aparecen en un estado, por día. Misma
 * forma y signo que `agregados`, así pasan por `porRubro` igual que lo confirmado.
 */
async function gastosPorConfirmar(desde, hasta = desde) {
  return db.query(`
    SELECT ${sqlMes('a.fecha')} AS mes, CAST(substr(a.fecha,1,2) AS UNSIGNED) AS dia, 'gasto' AS tipo, COALESCE(a.moneda,'DOP') AS moneda, a.categoria_id,
           COUNT(*) AS n, SUM(a.monto) AS total
      FROM tr_avisos a WHERE a.estado = 'pendiente' AND a.monto < 0 AND COALESCE(NULLIF(a.tipo,''),'gasto') = 'gasto' AND ${sqlMes('a.fecha')} BETWEEN ? AND ?
     GROUP BY mes, dia, moneda, a.categoria_id`, [desde, hasta])
}

const mesVacio = mes => ({ mes, ingreso: 0, nomina: 0, gasto: 0, devoluciones: 0, gasto_usd: 0, ingreso_usd: 0, sin_convertir: 0 })

function cerrarMes(t) {
  const ingreso = r2(t.ingreso)
  const gasto = r2(t.gasto)
  return {
    ...t, ingreso, gasto, nomina: r2(t.nomina), devoluciones: r2(t.devoluciones),
    gasto_usd: r2(t.gasto_usd), ingreso_usd: r2(t.ingreso_usd),
    neto: r2(ingreso - gasto), ahorro_pct: pct(ingreso - gasto, ingreso),
  }
}

function sumarPorMes(filas, tasas) {
  const out = new Map()
  for (const f of filas) {
    if (!out.has(f.mes)) out.set(f.mes, mesVacio(f.mes))
    const t = out.get(f.mes)
    const dop = tasas.aDop(f.total, f.moneda, f.mes)
    if (dop === null) { t.sin_convertir += f.n; continue }
    if (f.tipo === 'gasto') {
      t.gasto -= dop
      t.devoluciones += tasas.aDop(f.devuelto, f.moneda, f.mes)
      if (f.moneda === 'USD') t.gasto_usd -= f.total
    } else {
      t.ingreso += dop
      if (f.tipo === 'nomina') t.nomina += dop
      if (f.moneda === 'USD') t.ingreso_usd += f.total
    }
  }
  return new Map([...out].map(([mes, t]) => [mes, cerrarMes(t)]))
}

/** Serie mensual continua: los meses sin movimientos vienen en cero. */
async function serie(desde, hasta) {
  const [filas, avisos, tasas] = await Promise.all([agregados(desde, hasta), gastosPorConfirmar(desde, hasta), cargarTasas()])
  const porMes = sumarPorMes(filas, tasas)
  const pendientes = sumarPorMes(avisos, tasas)
  const actual = mesActual()
  return rangoMeses(desde, hasta).map(mes => ({ ...(porMes.get(mes) || cerrarMes(mesVacio(mes))), por_confirmar: pendientes.get(mes)?.gasto || 0, parcial: mes === actual }))
}

/** Totales de un período: el ahorro es Σneto/Σingreso, no el promedio de los porcentajes. */
function totalizar(meses) {
  const t = meses.reduce((a, m) => ({ ingreso: a.ingreso + m.ingreso, gasto: a.gasto + m.gasto }), { ingreso: 0, gasto: 0 })
  return { ingreso: r2(t.ingreso), gasto: r2(t.gasto), neto: r2(t.ingreso - t.gasto), ahorro_pct: pct(t.ingreso - t.gasto, t.ingreso) }
}

/** Los `n` meses cerrados anteriores a `mes`, desde el primero con datos. Nunca incluye el mes en curso. */
async function mesesBase(mes, n) {
  const primero = await db.get(`SELECT MIN(${MES}) AS m FROM tr_movimientos m WHERE ${CONTABLE} AND ${CON_FECHA}`)
  const hasta = sumarMeses(mes > mesActual() ? mesActual() : mes, -1)
  return primero?.m ? rangoMeses(sumarMeses(hasta, 1 - n), hasta).filter(m => m >= primero.m) : []
}

/** Gasto por rubro de cada mes del rango. → Map(rubro_id|null → { total, n, meses: Map(mes→total), subs: Map(id|null→{ total, n }) }) */
function porRubro(filas, tasas, arbol) {
  const out = new Map()
  for (const f of filas) {
    if (f.tipo !== 'gasto') continue
    const dop = tasas.aDop(f.total, f.moneda, f.mes)
    if (dop === null) continue
    const rubro = arbol.rubroDe(f.categoria_id)
    const id = rubro ? rubro.id : null
    if (!out.has(id)) out.set(id, { id, rubro, total: 0, meses: new Map(), subs: new Map(), n: 0 })
    const o = out.get(id)
    o.n += f.n
    o.total -= dop
    o.meses.set(f.mes, (o.meses.get(f.mes) || 0) - dop)
    const subId = rubro && f.categoria_id !== rubro.id ? f.categoria_id : null
    if (!o.subs.has(subId)) o.subs.set(subId, { total: 0, n: 0 })
    const s = o.subs.get(subId)
    s.total -= dop
    s.n += f.n
  }
  return out
}

const datosRubro = o => ({
  rubro_id: o.id,
  nombre: o.rubro ? o.rubro.nombre : 'Sin categoría',
  color: o.rubro?.color || null,
  icono: o.rubro?.icono || null,
})

/**
 * Presupuesto de cada rubro en un mes: el propio del mes o, si no hay, el de todos
 * los meses ('default'). Uno puesto a una subcategoría suma a su rubro, salvo que
 * el rubro tenga el suyo.
 */
async function presupuestos(mes, arbol) {
  const filas = await db.query("SELECT categoria_id, month, amount FROM tr_planned_expenses WHERE month IN (?, 'default') AND categoria_id IS NOT NULL ORDER BY month = 'default' DESC", [mes])
  const vigente = new Map(filas.map(f => [f.categoria_id, Number(f.amount)]))
  const out = new Map()
  for (const [id, monto] of vigente) {
    const raiz = arbol.rubroDe(id)?.id
    if (raiz && monto > 0 && (raiz === id || !vigente.has(raiz))) out.set(raiz, (out.get(raiz) || 0) + monto)
  }
  return out
}

/** Contadores que dicen cuánto confiar en los totales de un rango de meses. */
async function calidad(desde, hasta) {
  const tasas = await cargarTasas()
  const idTarjeta = config.valor('rubros.pago_tarjeta')
  const [c, monedas] = await Promise.all([
    db.get(`
      SELECT SUM(COALESCE(m.tipo,'') NOT IN ('gasto','ingreso','nomina','transferencia')) AS sin_tipo,
             SUM(m.tipo = 'gasto' AND m.categoria_id IS NULL) AS sin_categoria,
             SUM(m.categoria_id = ? AND m.tipo <> 'transferencia') AS pagos_tarjeta_mal
        FROM tr_movimientos m WHERE ${MES} BETWEEN ? AND ?`, [idTarjeta, desde, hasta]),
    db.query(`SELECT ${MES} AS mes, m.moneda, COUNT(*) AS n FROM tr_movimientos m
               WHERE ${CONTABLE} AND ${MES} BETWEEN ? AND ? AND COALESCE(m.moneda,'DOP') <> 'DOP' GROUP BY mes, m.moneda`, [desde, hasta]),
  ])
  return {
    sin_tipo: Number(c.sin_tipo) || 0,
    sin_categoria: Number(c.sin_categoria) || 0,
    pagos_tarjeta_mal: Number(c.pagos_tarjeta_mal) || 0,
    sin_convertir: monedas.filter(x => x.moneda !== 'USD').reduce((a, x) => a + x.n, 0),
    meses_sin_tasa: [...new Set(monedas.filter(x => x.moneda === 'USD' && tasas.tasa(x.mes).estimada).map(x => x.mes))].sort(),
  }
}

/** Todo lo que se necesita para leer un mes: totales, lo habitual, rubros, fuentes de ingreso y mayores gastos. */
async function resumen(mes) {
  const parcial = mes === mesActual()
  const base = await mesesBase(mes, config.valor('inicio.meses_promedio'))
  const [filas, tasas, arbol, cal, mayores, avisos] = await Promise.all([
    agregados(base[0] || mes, mes), cargarTasas(), arbolCategorias(), calidad(mes, mes),
    db.query(`
      SELECT m.id, m.fecha, m.concepto, m.monto, COALESCE(m.moneda,'DOP') AS moneda, m.tipo, m.categoria_id, m.banco AS terminal, ${SQL_CUENTA} AS cuenta
        FROM tr_movimientos m ${JOIN_CUENTA}
       WHERE m.tipo = 'gasto' AND m.monto < 0 AND ${MES} = ?`, [mes]),
    gastosPorConfirmar(mes),
  ])
  const ptos = await presupuestos(mes, arbol)

  const totales = sumarPorMes(filas, tasas)
  const de = m => totales.get(m) || cerrarMes(mesVacio(m))
  const actual = de(mes)
  const promedio = k => (base.length ? r2(base.reduce((a, m) => a + de(m)[k], 0) / base.length) : null)

  const grupos = porRubro(filas, tasas, arbol)
  const pendientes = porRubro(avisos, tasas, arbol)
  const sinGasto = id => ({ id, rubro: arbol.porId.get(id) || null, meses: new Map() })
  for (const id of [...pendientes.keys(), ...ptos.keys()]) if (!grupos.has(id)) grupos.set(id, sinGasto(id))
  const rubros = [...grupos.values()].map(o => {
    const total = r2(o.meses.get(mes) || 0)
    const habitual = base.length ? r2(base.reduce((a, m) => a + (o.meses.get(m) || 0), 0) / base.length) : null
    return { ...datosRubro(o), total, por_confirmar: r2(pendientes.get(o.id)?.total || 0), habitual, presupuesto: ptos.get(o.id) ?? null, pct: pct(total, actual.gasto) }
  }).filter(r => r.total || r.por_confirmar || r.presupuesto || r.habitual).sort((a, b) => (b.total + b.por_confirmar) - (a.total + a.por_confirmar))

  const fuentes = new Map()
  for (const f of filas) {
    const dop = f.mes === mes && f.tipo !== 'gasto' ? tasas.aDop(f.total, f.moneda, mes) : null
    if (dop === null) continue
    const rubro = arbol.rubroDe(f.categoria_id)
    const o = fuentes.get(rubro?.id ?? null) || { ...datosRubro({ id: rubro?.id ?? null, rubro }), total: 0, n: 0 }
    o.total += dop
    o.n += f.n
    fuentes.set(o.rubro_id, o)
  }

  const t = tasas.tasa(mes)
  return {
    mes, parcial, ...actual,
    por_confirmar: { gasto: r2([...pendientes.values()].reduce((a, o) => a + o.total, 0)), n: [...pendientes.values()].reduce((a, o) => a + o.n, 0) },
    tasa: { usd_dop: t.valor, mes: t.mes, estimada: t.estimada },
    habitual: { meses: base.length, ingreso: promedio('ingreso'), gasto: promedio('gasto'), neto: promedio('neto') },
    rubros,
    ingresos: [...fuentes.values()].map(o => ({ ...o, total: r2(o.total) })).sort((a, b) => b.total - a.total),
    mayores: mayores
      .map(m => {
        const rubro = arbol.rubroDe(m.categoria_id)
        const propia = arbol.porId.get(m.categoria_id)
        return {
          ...m, fecha: isoDeDmy(m.fecha), monto_dop: r2(tasas.aDop(m.monto, m.moneda, mes) ?? 0), rubro_id: rubro?.id ?? null,
          categoria: rubro?.nombre ?? null, sub_categoria: propia && propia !== rubro ? propia.nombre : null, color: rubro?.color ?? null,
        }
      })
      .sort((a, b) => a.monto_dop - b.monto_dop).slice(0, 10),
    calidad: cal,
  }
}

/**
 * Gasto acumulado día a día contra lo habitual a esa misma altura del mes.
 * `gasto` es lo confirmado; `con_avisos` le suma lo que falta por confirmar.
 */
async function ritmo(mes) {
  const base = await mesesBase(mes, config.valor('inicio.meses_promedio'))
  const desde = base[0] || mes
  const [filas, avisos, tasas] = await Promise.all([
    db.query(`SELECT ${MES} AS mes, ${DIA} AS dia, COALESCE(m.moneda,'DOP') AS moneda, SUM(m.monto) AS total
                FROM tr_movimientos m WHERE m.tipo = 'gasto' AND ${MES} BETWEEN ? AND ? GROUP BY mes, dia, moneda`, [desde, mes]),
    gastosPorConfirmar(mes), cargarTasas(),
  ])
  const avisado = new Map()
  for (const a of avisos) avisado.set(a.dia, (avisado.get(a.dia) || 0) - (tasas.aDop(a.total, a.moneda, mes) || 0))
  const gasto = new Map()
  for (const f of filas) {
    const dop = tasas.aDop(f.total, f.moneda, f.mes)
    if (dop !== null) gasto.set(`${f.mes}|${f.dia}`, (gasto.get(`${f.mes}|${f.dia}`) || 0) - dop)
  }
  const dias = ultimoDia(mes)
  const corte = mes === mesActual() ? Number(hoy().slice(8, 10)) : dias
  let acumulado = 0
  let porConfirmar = 0
  let habitual = 0
  const puntos = []
  for (let d = 1; d <= dias; d++) {
    acumulado += gasto.get(`${mes}|${d}`) || 0
    porConfirmar += avisado.get(d) || 0
    // El último día del mes recoge los días 29-31 de los meses base más largos.
    for (const b of base) for (let x = d; x <= (d === dias ? 31 : d); x++) habitual += (gasto.get(`${b}|${x}`) || 0) / base.length
    puntos.push({ dia: d, gasto: d <= corte ? r2(acumulado) : null, con_avisos: d <= corte ? r2(acumulado + porConfirmar) : null, habitual: base.length ? r2(habitual) : null })
  }
  return { mes, corte, meses_base: base.length, puntos }
}

module.exports = {
  serie, resumen, ritmo, calidad, totalizar, mesesBase, agregados, gastosPorConfirmar, sumarPorMes, porRubro, datosRubro,
  arbolCategorias, presupuestos, MES, DIA, COMERCIO, CONTABLE, CON_FECHA,
}
