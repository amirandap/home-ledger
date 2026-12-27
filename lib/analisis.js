'use strict'
/**
 * Reportes de Análisis sobre el libro contable (lib/finanzas.js): categorías,
 * comercios, cargos que se repiten y hábitos.
 *
 * Los totales son lo confirmado. Lo que falta por confirmar va aparte, y solo se
 * suma al comparar un período con otro: si no, el mes en curso siempre bajaría.
 */
const db = require('../db')
const config = require('./config')
const { HttpError } = require('./http')
const { r2, pct, cargarTasas } = require('./dinero')
const { hoy, mesActual, sumarDias, sumarMeses, diasEntre, rangoMeses, ultimoDia, sqlISO } = require('./fechas')
const { terminales } = require('./cuentas')
const f = require('./finanzas')
const { MES, COMERCIO } = f

// TODO(config): pasar a la clave 'rubros.transporte' (tipo 'rubros', por defecto [2, 9]).
const VENTANA = 12 // meses que muestra la evolución de una categoría, aunque el período sea más corto

/** El mismo comercio puede venir con otras mayúsculas o acentos según el mes. */
const clave = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase()

/** Condición SQL para dejar fuera conceptos que no son comercios (transferencias, nómina…). */
function sqlComercioReal() {
  const pref = config.valor('comercios.excluidos')
  return {
    sql: [...pref.map(() => 'UPPER(m.concepto) NOT LIKE ?'), "COALESCE(m.concepto,'') <> ''"].join(' AND '),
    args: pref.map(p => `${p.toUpperCase()}%`),
  }
}

/** Gasto por comercio en un rango. Con `rubroId` (null = sin categoría), solo ese rubro y con todos sus conceptos. */
async function comercios(desde, hasta, { rubroId, limite = 10 } = {}) {
  const deRubro = rubroId !== undefined
  const real = deRubro ? { sql: '1=1', args: [] } : sqlComercioReal()
  const [filas, tasas, arbol] = await Promise.all([
    db.query(`SELECT ${COMERCIO} AS comercio, ${MES} AS mes, COALESCE(m.moneda,'DOP') AS moneda, m.categoria_id, COUNT(*) AS n, SUM(m.monto) AS total
                FROM tr_movimientos m WHERE m.tipo = 'gasto' AND ${MES} BETWEEN ? AND ? AND ${real.sql}
               GROUP BY comercio, mes, m.moneda, m.categoria_id`, [desde, hasta, ...real.args]),
    cargarTasas(), f.arbolCategorias(),
  ])
  const out = new Map()
  for (const x of filas) {
    if (deRubro && (arbol.rubroDe(x.categoria_id)?.id ?? null) !== rubroId) continue
    const dop = tasas.aDop(x.total, x.moneda, x.mes)
    if (dop === null) continue
    const k = clave(x.comercio)
    const c = out.get(k) || { comercio: x.comercio, n: 0, total: 0 }
    c.n += x.n
    c.total -= dop
    out.set(k, c)
  }
  return [...out.values()].map(c => ({ ...c, total: r2(c.total) })).filter(c => c.total > 0).sort((a, b) => b.total - a.total).slice(0, limite)
}

/** Un mes completo: el resumen, sus comercios y el mismo mes del año pasado. */
async function mes(m) {
  const antes = sumarMeses(m, -12)
  const [resumen, lista, [pasado]] = await Promise.all([f.resumen(m), comercios(m, m), f.serie(antes, antes)])
  return { ...resumen, comercios: lista, hace_un_anio: pasado.gasto || pasado.ingreso ? { mes: antes, gasto: pasado.gasto, ingreso: pasado.ingreso } : null, meta_ahorro_pct: config.valor('metas.ahorro_pct') }
}

/**
 * El período anterior del mismo largo. Si el actual termina en el mes en curso, su
 * último mes se corta en el mismo día. null si no hay datos que lo cubran entero.
 */
async function periodoAnterior(desde, hasta) {
  const n = rangoMeses(desde, hasta).length
  const p = { desde: sumarMeses(desde, -n), hasta: sumarMeses(desde, -1), dia: hasta === mesActual() ? Number(hoy().slice(8, 10)) : 31 }
  const primero = await db.get(`SELECT MIN(${MES}) AS m FROM tr_movimientos m WHERE ${f.CONTABLE} AND ${f.CON_FECHA}`)
  return primero?.m && p.desde >= primero.m && hasta <= mesActual() ? p : null
}

/** Base común de la lista de categorías y del detalle de una: por rubro, el período, el anterior y la serie. */
async function porPeriodo(desde, hasta) {
  const previo = await periodoAnterior(desde, hasta)
  const inicioSerie = sumarMeses(hasta, 1 - VENTANA) < desde ? sumarMeses(hasta, 1 - VENTANA) : desde
  const inicio = previo && previo.desde < inicioSerie ? previo.desde : inicioSerie
  const [filas, avisos, corte, tasas, arbol] = await Promise.all([
    f.agregados(inicio, hasta), f.gastosPorConfirmar(inicio, hasta),
    previo ? f.agregados(previo.hasta, previo.hasta, { hastaDia: previo.dia }) : [],
    cargarTasas(), f.arbolCategorias(),
  ])
  const agrupar = lista => f.porRubro(lista, tasas, arbol)
  // Los promedios al mes son de meses cerrados y con datos, igual que en Meses y Hábitos.
  const conDatos = new Set(filas.map(x => x.mes))
  const cerrados = rangoMeses(desde, hasta).filter(m => m < mesActual() && conDatos.has(m))
  const entre = (lista, a, b) => lista.filter(x => x.mes >= a && x.mes <= b)
  return {
    previo, arbol, meses: rangoMeses(inicioSerie, hasta), cerrados: cerrados.length,
    alMes: o => (cerrados.length ? r2(cerrados.reduce((a, m) => a + (o?.meses.get(m) || 0), 0) / cerrados.length) : null),
    actual: agrupar(entre(filas, desde, hasta)), pendiente: agrupar(entre(avisos, desde, hasta)), historia: agrupar(filas),
    anterior: previo && agrupar([
      ...filas.filter(x => x.mes >= previo.desde && x.mes < previo.hasta), ...corte,
      ...avisos.filter(x => x.mes >= previo.desde && (x.mes < previo.hasta || (x.mes === previo.hasta && x.dia <= previo.dia))),
    ]),
  }
}

/** Cuánto cambió contra el período anterior, contando a los dos lados lo que falta por confirmar. */
const comparar = (o, pend, ant, hay) => {
  if (!hay) return { anterior: null, cambio: null }
  return { anterior: r2(ant?.total || 0), cambio: r2((o?.total || 0) + (pend?.total || 0) - (ant?.total || 0)) }
}
const sumar = grupos => [...grupos.values()].reduce((a, o) => a + o.total, 0)

/** Gasto por rubro en un rango: total, parte, cambio contra el período anterior y evolución mensual. */
async function rubros(desde, hasta) {
  const p = await porPeriodo(desde, hasta)
  const total = sumar(p.actual)
  const ids = new Set([...p.actual.keys(), ...p.pendiente.keys(), ...(p.anterior ? p.anterior.keys() : [])])
  return {
    desde, hasta, meses: p.meses, meses_cerrados: p.cerrados, anterior: p.previo && { ...p.previo, total: r2(sumar(p.anterior)) },
    total: r2(total), por_confirmar: r2(sumar(p.pendiente)), al_mes: p.cerrados ? r2([...p.actual.values()].reduce((a, o) => a + p.alMes(o), 0)) : null,
    cambio: p.previo ? r2(total + sumar(p.pendiente) - sumar(p.anterior)) : null,
    rubros: [...ids].map(id => {
      const o = p.actual.get(id)
      const hist = p.historia.get(id) || p.pendiente.get(id)
      return {
        ...f.datosRubro(hist), total: r2(o?.total || 0), n: o?.n || 0, pct: pct(o?.total || 0, total), al_mes: p.alMes(o), por_confirmar: r2(p.pendiente.get(id)?.total || 0),
        ...comparar(o, p.pendiente.get(id), p.anterior?.get(id), !!p.previo),
        serie: p.meses.map(m => r2(p.historia.get(id)?.meses.get(m) || 0)),
      }
    }).sort((a, b) => b.total - a.total),
  }
}

/** Una categoría por dentro: su evolución, subcategorías y comercios. `id` null = sin categoría. */
async function rubro(id, desde, hasta) {
  const [p, lista] = await Promise.all([porPeriodo(desde, hasta), comercios(desde, hasta, { rubroId: id })])
  const cat = id === null ? null : p.arbol.porId.get(id)
  if (id !== null && (!cat || p.arbol.rubroDe(id) !== cat)) throw new HttpError(404, 'Esa categoría no existe')
  const o = p.actual.get(id)
  const ant = p.anterior?.get(id)
  const subs = new Set([...(o?.subs.keys() || []), ...(ant?.subs.keys() || [])])
  return {
    ...f.datosRubro({ id, rubro: cat }), desde, hasta, meses: p.meses, anterior_periodo: p.previo,
    total: r2(o?.total || 0), n: o?.n || 0, pct: pct(o?.total || 0, sumar(p.actual)), al_mes: p.alMes(o), meses_cerrados: p.cerrados, por_confirmar: r2(p.pendiente.get(id)?.total || 0),
    ...comparar(o, p.pendiente.get(id), ant, !!p.previo),
    serie: p.meses.map(m => r2(p.historia.get(id)?.meses.get(m) || 0)),
    // Lo puesto directo en el rubro solo se nombra si hay otras subcategorías de las que distinguirlo.
    subs: subs.size === 1 && subs.has(null) ? [] : [...subs].map(s => ({
      categoria_id: s, nombre: s ? p.arbol.porId.get(s).nombre : 'Sin subcategoría', total: r2(o?.subs.get(s)?.total || 0), n: o?.subs.get(s)?.n || 0,
      ...comparar(o?.subs.get(s), p.pendiente.get(id)?.subs.get(s), ant?.subs.get(s), !!p.previo),
    })).sort((a, b) => b.total - a.total),
    comercios: lista,
  }
}

const mediana = v => { const s = [...v].sort((a, b) => a - b); const i = s.length >> 1; return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2 }
const indice = m => Number(m.slice(0, 4)) * 12 + Number(m.slice(5))

const MESES_MIN = 3        // meses distintos con cargo para decir que se repite
const MISMO_PRECIO = 0.03  // variación que no es un cambio de precio (redondeo, tasa del día)
const REGULAR = 0.7        // parte de los cobros que llega con el mismo intervalo
const DIAS_MARGEN = 10     // atraso normal de un cobro
const DIAS_PERDIDO = 60    // sin cargo ni estado nuevo que lo desmienta, se da por terminado

/**
 * Clasifica un cargo que se repite. `g.meses`: [{ mes, total, n }] en orden; `g.ultima`
 * la fecha del último cargo; `cubierto` hasta qué día hay datos de su cuenta. Función pura.
 *
 *   fijo       el mismo monto cada vez (suscripción, cuota)
 *   parecido   varía poco (servicios)
 *   variable   consumo habitual, no un cargo fijo: varía mucho o no llega cada tanto tiempo igual
 */
function clasificarRecurrente(g, { cubierto, fechaHoy }) {
  const totales = g.meses.map(m => m.total)
  const tipico = mediana(totales)
  // Con 4 meses o más se ignora el más alejado: un cobro doble o prorrateado no lo vuelve variable.
  const desvios = totales.map(t => Math.abs(t - tipico) / tipico).sort((a, b) => a - b)
  const desvio = desvios[desvios.length >= 4 ? desvios.length - 2 : desvios.length - 1]
  const saltos = g.meses.slice(1).map((m, i) => indice(m.mes) - indice(g.meses[i].mes))
  const cada = Math.round(mediana(saltos))
  const regular = saltos.filter(x => x === cada).length >= saltos.length * REGULAR

  // Precio por cargo, agrupado en tramos seguidos del mismo valor. Pocos tramos y largos, sin
  // volver a un valor anterior, son cambios de precio; lo demás es un monto que varía.
  const tramos = []
  for (const m of g.meses) {
    const precio = m.total / m.n
    const u = tramos[tramos.length - 1]
    if (u && Math.abs(precio - u.precio) / u.precio < MISMO_PRECIO) u.meses++
    else tramos.push({ precio, desde: m.mes, meses: 1 })
  }
  const [previo, actual] = [tramos[tramos.length - 2], tramos[tramos.length - 1]]
  const nuevo = !tramos.slice(0, -1).some(t => Math.abs(t.precio - actual.precio) / actual.precio < MISMO_PRECIO)
  const escalonado = nuevo && tramos.length * 2 <= g.meses.length + 1
  const cambio = escalonado && previo?.meses >= 2 ? { de: r2(previo.precio), a: r2(actual.precio), pct: Math.round((actual.precio / previo.precio - 1) * 1000) / 10, desde: actual.desde } : null

  const clase = !regular ? 'variable' : desvio < 0.05 || escalonado ? 'fijo' : desvio < 0.3 && g.meses.length > MESES_MIN ? 'parecido' : 'variable'
  // Lo que cuesta hoy: los meses al precio actual, sin el que está en curso si hay otro con qué medir.
  const vigentes = g.meses.slice(clase === 'fijo' ? -actual.meses : -6)
  const cerrados = vigentes.filter(m => m.mes < fechaHoy.slice(0, 7))
  const monto = mediana((cerrados.length ? cerrados : vigentes).map(m => m.total))

  const esperado = sumarDias(g.ultima, Math.round(cada * 30.5) + DIAS_MARGEN)
  const activo = !((cubierto && cubierto > esperado) || diasEntre(esperado, fechaHoy) > DIAS_PERDIDO)
  return { clase, cada, cargos: Math.round(mediana(g.meses.map(m => m.n))), monto: r2(monto), al_anio: r2((monto * 12) / cada), cambio, activo }
}

/**
 * Cargos que se repiten: mismo comercio en 3 meses o más de los últimos 12 y el
 * actual. `en_pagos` dice si ya se le sigue en Pagos; lo activo que no está ahí se
 * cobra solo sin que nadie lo vigile. El consumo habitual (super, gasolina) no sale.
 */
async function recurrentes() {
  const hasta = mesActual()
  const desde = sumarMeses(hasta, -12)
  const real = sqlComercioReal()
  const [filas, cobertura, mapa, tasas, arbol, vinculados, plantillas, reglas] = await Promise.all([
    db.query(`SELECT ${COMERCIO} AS comercio, ${MES} AS mes, COALESCE(m.moneda,'DOP') AS moneda, MAX(m.categoria_id) AS categoria_id, COUNT(*) AS n, -SUM(m.monto) AS total,
                     MAX(${sqlISO('m.fecha')}||'|'||COALESCE(m.banco,'')) AS ultima
                FROM tr_movimientos m WHERE m.tipo = 'gasto' AND ${MES} BETWEEN ? AND ? AND ${real.sql}
               GROUP BY comercio, mes, m.moneda HAVING total > 0`, [desde, hasta, ...real.args]),
    db.query(`SELECT COALESCE(m.banco,'') AS banco, MAX(${sqlISO('m.fecha')}) AS al FROM tr_movimientos m WHERE ${MES} <= ? GROUP BY COALESCE(m.banco,'')`, [hasta]),
    terminales(), cargarTasas(), f.arbolCategorias(),
    db.query(`SELECT DISTINCT ${COMERCIO} AS comercio FROM tr_bill_payment_allocations a JOIN tr_movimientos m ON m.id = a.movimiento_id`),
    db.query('SELECT name, vendor_name FROM tr_bill_templates WHERE is_active = 1'),
    db.query('SELECT pattern FROM tr_cat_rules WHERE enabled = 1 AND bill_template_id IS NOT NULL'),
  ])
  // Hasta qué día hay datos de cada cuenta, contando todos sus terminales: si renovó la tarjeta, el cargo sigue en la nueva.
  const cuentaDe = new Map(mapa.map(t => [t.terminal, t.cuenta_id]))
  const cubierto = new Map()
  for (const c of cobertura) {
    const k = cuentaDe.get(c.banco) ?? c.banco
    if (!(cubierto.get(k) > c.al)) cubierto.set(k, c.al)
  }
  const conFactura = new Set(vinculados.map(v => clave(v.comercio)))
  const textos = [...plantillas.flatMap(p => [p.name, p.vendor_name]), ...reglas.map(r => r.pattern)].map(clave).filter(t => t.length >= 4)

  const grupos = new Map()
  for (const x of filas) {
    const k = `${clave(x.comercio)}|${x.moneda}`
    if (!grupos.has(k)) grupos.set(k, { comercio: x.comercio, moneda: x.moneda, meses: new Map(), ultima: '' })
    const g = grupos.get(k)
    const m = g.meses.get(x.mes) || { mes: x.mes, total: 0, n: 0 }
    g.meses.set(x.mes, { mes: x.mes, total: m.total + x.total, n: m.n + x.n })
    if (x.ultima > g.ultima) { g.ultima = x.ultima; g.categoria_id = x.categoria_id }
  }
  const items = [...grupos.values()].filter(g => g.meses.size >= MESES_MIN).map(g => {
    const [ultima, banco] = g.ultima.split('|')
    const meses = [...g.meses.values()].sort((a, b) => a.mes.localeCompare(b.mes))
    const c = clasificarRecurrente({ meses, ultima }, { cubierto: cubierto.get(cuentaDe.get(banco) ?? banco), fechaHoy: hoy() })
    const rubro = arbol.rubroDe(g.categoria_id)
    const nombre = clave(g.comercio)
    const dop = v => { const x = tasas.aDop(v, g.moneda, hasta); return x === null ? null : r2(x) }
    return {
      comercio: g.comercio, moneda: g.moneda, rubro_id: rubro?.id ?? null, categoria: rubro?.nombre ?? null, color: rubro?.color ?? null, ...c, al_anio_dop: dop(c.al_anio), al_mes_dop: dop(c.al_anio / 12),
      ultima, serie: rangoMeses(desde, hasta).map(m => r2(g.meses.get(m)?.total || 0)),
      en_pagos: conFactura.has(nombre) || textos.some(t => nombre.includes(t)),
    }
  }).filter(i => i.clase !== 'variable').sort((a, b) => (b.al_anio_dop || 0) - (a.al_anio_dop || 0))
  const activos = items.filter(i => i.activo)
  const t = tasas.tasa(hasta)
  return {
    desde, hasta, items, tasa: { usd_dop: t.valor, estimada: t.estimada },
    total: { n: activos.length, al_mes: r2(activos.reduce((a, i) => a + (i.al_mes_dop || 0), 0)), al_anio: r2(activos.reduce((a, i) => a + (i.al_anio_dop || 0), 0)) },
  }
}

/**
 * Hábitos: lo que cambia decisiones de gasto, siempre "al mes" y sobre meses cerrados
 * (el mes en curso no tiene todavía ni la nómina ni los gastos completos).
 */
async function habitos(desde, hasta) {
  const todos = await f.serie(desde, hasta)
  const cerrados = todos.filter(m => !m.parcial && m.mes < mesActual() && (m.ingreso || m.gasto))
  const base = cerrados.length ? cerrados : todos.filter(m => m.ingreso || m.gasto)
  if (!base.length) return { desde, hasta, meses: [] }
  const [a, b, n] = [base[0].mes, base[base.length - 1].mes, base.length]
  const limite = config.valor('habitos.gasto_chico')
  const real = sqlComercioReal()
  const [filas, dias, chicas, tasas, arbol] = await Promise.all([
    f.agregados(a, b),
    db.query(`SELECT DAYOFWEEK(${sqlISO('m.fecha')}) - 1 AS dia, ${MES} AS mes, COALESCE(m.moneda,'DOP') AS moneda, m.categoria_id, SUM(m.monto) AS total
                FROM tr_movimientos m WHERE m.tipo = 'gasto' AND ${MES} BETWEEN ? AND ? GROUP BY dia, mes, m.moneda, m.categoria_id`, [a, b]),
    // Solo en RD$: las chicas en US$ son suscripciones, y ya están en Recurrentes.
    db.query(`SELECT ${COMERCIO} AS comercio, COUNT(*) AS n, -SUM(m.monto) AS total
                FROM tr_movimientos m WHERE m.tipo = 'gasto' AND m.monto < 0 AND m.monto >= ? AND COALESCE(m.moneda,'DOP') = 'DOP' AND ${MES} BETWEEN ? AND ? AND ${real.sql}
               GROUP BY comercio ORDER BY total DESC`, [-limite, a, b, ...real.args]),
    cargarTasas(), f.arbolCategorias(),
  ])

  // Manda la lista que nombre a la categoría más cercana: así una subcategoría puede ir en otro grupo que su rubro.
  const grupoDe = listas => id => {
    for (let c = arbol.porId.get(id), i = 0; c && i < 6; c = arbol.porId.get(c.parent_id), i++) {
      const g = listas.find(l => l.ids.includes(c.id))
      if (g) return g.clave
    }
    return null
  }
  const mensual = v => r2(v / n)

  const total = f.totalizar(base)
  const uso = grupoDe([{ clave: 'necesidades', ids: config.valor('rubros.necesidades') }, { clave: 'gustos', ids: config.valor('rubros.gustos') }])
  const grupos = [
    { clave: 'necesidades', nombre: 'Necesidades', meta_pct: config.valor('metas.necesidades_pct') },
    { clave: 'gustos', nombre: 'Gustos', meta_pct: config.valor('metas.gustos_pct') },
    { clave: null, nombre: 'Lo demás', meta_pct: null },
  ].map(g => {
    const partes = f.porRubro(filas.filter(x => uso(x.categoria_id) === g.clave), tasas, arbol)
    const suma = sumar(partes)
    return {
      ...g, clave: g.clave || 'resto', al_mes: mensual(suma), pct: pct(suma, total.ingreso),
      rubros: [...partes.values()].map(o => ({ ...f.datosRubro(o), al_mes: mensual(o.total) })).filter(r => r.al_mes).sort((x, y) => y.al_mes - x.al_mes),
    }
  })

  /** Series por mes de unas cuantas categorías, con compras y monto promedio de cada una. */
  const comparados = series => {
    const cual = grupoDe(series.map((s, i) => ({ clave: String(i), ids: s.ids })))
    const partes = series.map((s, i) => {
      const suyas = filas.filter(x => x.tipo === 'gasto' && cual(x.categoria_id) === String(i))
      const meses = new Map(base.map(m => [m.mes, 0]))
      let suma = 0
      let compras = 0
      for (const x of suyas) {
        const dop = tasas.aDop(x.total, x.moneda, x.mes)
        if (dop === null) continue
        suma -= dop
        compras += x.n
        meses.set(x.mes, (meses.get(x.mes) || 0) - dop)
      }
      return { rubro_id: s.ids[0], nombre: s.nombre || arbol.porId.get(s.ids[0])?.nombre, al_mes: mensual(suma), compras_al_mes: Math.round((compras / n) * 10) / 10, por_compra: compras ? r2(suma / compras) : null, serie: base.map(m => r2(meses.get(m.mes))) }
    }).filter(s => s.al_mes > 0)
    const suma = partes.reduce((x, s) => x + s.al_mes, 0)
    return { al_mes: r2(suma), partes: partes.map(s => ({ ...s, pct: pct(s.al_mes, suma) })) }
  }

  // Cuántos lunes, martes… hubo: el promedio de un día de la semana es por cada uno de esos días.
  const veces = Array(7).fill(0)
  for (const m of base) for (let d = 1; d <= ultimoDia(m.mes); d++) veces[new Date(`${m.mes}-${String(d).padStart(2, '0')}T00:00:00Z`).getUTCDay()]++
  const porDia = Array(7).fill(0)
  for (const x of dias) if (uso(x.categoria_id) === 'gustos') porDia[x.dia] -= tasas.aDop(x.total, x.moneda, x.mes) || 0

  const sumaChicas = chicas.reduce((s, c) => s + c.total, 0)
  return {
    desde: a, hasta: b, meses: base.map(m => m.mes), parcial: base === cerrados ? false : base.some(m => m.parcial),
    ingreso_al_mes: mensual(total.ingreso), gasto_al_mes: mensual(total.gasto), ahorro_al_mes: mensual(total.neto), ahorro_pct: total.ahorro_pct, meta_ahorro_pct: config.valor('metas.ahorro_pct'),
    grupos,
    comida: comparados([
      { ids: [config.valor('rubros.supermercados')] }, { ids: [config.valor('rubros.restaurantes')] }, { ids: [config.valor('rubros.delivery')] },
    ]),
    transporte: comparados(config.valor('rubros.transporte').map(id => ({ ids: [id] }))),
    chicas: {
      limite, al_mes: mensual(sumaChicas), compras_al_mes: Math.round(chicas.reduce((s, c) => s + c.n, 0) / n), pct_gasto: pct(sumaChicas, total.gasto),
      comercios: chicas.slice(0, 6).map(c => ({ comercio: c.comercio, n: c.n, total: r2(c.total), al_mes: mensual(c.total), por_compra: r2(c.total / c.n) })),
    },
    semana: [1, 2, 3, 4, 5, 6, 0].map(d => ({ dia: d, promedio: r2(porDia[d] / (veces[d] || 1)) })),
  }
}

module.exports = { mes, rubros, rubro, comercios, recurrentes, clasificarRecurrente, habitos }
