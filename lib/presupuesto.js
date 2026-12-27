'use strict'
/**
 * Presupuesto por rubro (tabla planned_expenses) e ingresos esperados (income_plan).
 *
 * Cada monto vale para todos los meses (month = 'default') o para uno solo
 * (month = AAAA-MM), que manda sobre el general. "Gastado" cuenta también lo que
 * falta por confirmar: el consumo de tarjeta llega al estado hasta un mes después y
 * sin eso nunca se vería a tiempo que un rubro se pasó.
 */
const db = require('../db')
const config = require('./config')
const { HttpError, campo } = require('./http')
const { r2, cargarTasas } = require('./dinero')
const { hoy, mesActual, ultimoDia, esMes } = require('./fechas')
const f = require('./finanzas')

const GENERAL = 'default'

/**
 * Cómo va un rubro. El ritmo sale de cuándo se gasta normalmente (el alquiler se va
 * el día 5, el super todo el mes), no de repartir el monto por días. Función pura.
 *
 *   proyectado   gastado + lo que normalmente falta de aquí a fin de mes
 *   estado       'pasado' | 'riesgo' (a este ritmo se pasa) | 'bien'
 */
function evaluar({ presupuesto, gastado, habitual, habitualHoy, avance, alertaPct }) {
  const conHistoria = habitual > 0
  const esperado = r2(presupuesto * Math.min(conHistoria ? habitualHoy / habitual : avance, 1))
  const proyectado = r2(gastado + (avance < 1 && conHistoria ? Math.max(habitual - habitualHoy, 0) : 0))
  const enRiesgo = avance < 1 && (conHistoria ? proyectado > presupuesto + 0.005 : gastado >= presupuesto * (alertaPct / 100))
  return { esperado, proyectado, queda: r2(presupuesto - gastado), estado: gastado > presupuesto + 0.005 ? 'pasado' : enRiesgo ? 'riesgo' : 'bien' }
}

/** Redondea hacia arriba a un número fácil de recordar: 11,748 → 12,000; 830 → 850. */
function redondear(v) {
  const paso = v < 1000 ? 50 : v < 5000 ? 100 : 500
  return Math.ceil(v / paso) * paso
}

/** Lo que falta por copiar de un mes a otro: montos propios de aquel que este no tiene. */
const TABLAS = [['tr_planned_expenses', 'categoria_id', 'amount, notes'], ['tr_income_plan', 'source', 'amount, notes, currency']]
const sqlPorCopiar = (tabla, columna) => `FROM ${tabla} o WHERE o.month = ? AND o.${columna} IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM ${tabla} d WHERE d.month = ? AND d.${columna} = o.${columna})`

/** De qué mes se puede copiar: el último anterior con montos propios, si aquí falta alguno. */
async function mesParaCopiar(mes) {
  const r = await db.get(`SELECT MAX(month) AS mes FROM (SELECT month FROM tr_planned_expenses UNION SELECT month FROM tr_income_plan) x WHERE month <> '${GENERAL}' AND month < ?`, [mes])
  if (!r?.mes || !esMes(r.mes)) return null
  const faltan = await Promise.all(TABLAS.map(([t, c]) => db.get(`SELECT COUNT(*) AS n ${sqlPorCopiar(t, c)}`, [r.mes, mes])))
  return faltan.some(f => f.n > 0) ? r.mes : null
}

/** Ingresos esperados de un mes: por cada fuente, el del mes o el general. */
async function ingresosEsperados(mes) {
  const filas = await db.query(`SELECT id, source, month, amount, currency FROM tr_income_plan WHERE month IN (?, '${GENERAL}') ORDER BY month = '${GENERAL}' DESC`, [mes])
  return [...new Map(filas.map(x => [x.source.trim().toLowerCase(), x])).values()].filter(x => Number(x.amount) > 0)
    .map(x => ({ id: x.id, nombre: x.source, monto: Number(x.amount), moneda: x.currency || 'DOP', solo_mes: x.month !== GENERAL }))
    .sort((a, b) => b.monto - a.monto)
}

async function presupuesto(mes) {
  const parcial = mes === mesActual()
  const dias = ultimoDia(mes)
  const dia = parcial ? Number(hoy().slice(8, 10)) : mes < mesActual() ? dias : 0
  const base = await f.mesesBase(mes, config.valor('inicio.meses_promedio'))
  const [filas, hastaHoy, avisos, tasas, arbol, propios, fuentes, copiar] = await Promise.all([
    f.agregados(base[0] && base[0] < mes ? base[0] : mes, mes),
    parcial && base.length ? f.agregados(base[0], base[base.length - 1], { hastaDia: dia }) : [],
    f.gastosPorConfirmar(mes), cargarTasas(), f.arbolCategorias(),
    db.query('SELECT categoria_id FROM tr_planned_expenses WHERE month = ?', [mes]), ingresosEsperados(mes), mesParaCopiar(mes),
  ])
  const ptos = await f.presupuestos(mes, arbol)
  const delMes = f.porRubro(filas.filter(x => x.mes === mes), tasas, arbol)
  const antes = f.porRubro(filas.filter(x => base.includes(x.mes)), tasas, arbol)
  const antesHoy = f.porRubro(hastaHoy, tasas, arbol)
  const pendiente = f.porRubro(avisos, tasas, arbol)
  const soloMes = new Set(propios.map(p => arbol.rubroDe(p.categoria_id)?.id))
  const promedio = (m, id) => (base.length ? r2(Math.max(m.get(id)?.total || 0, 0) / base.length) : null)
  const alertaPct = config.valor('alertas.presupuesto_pct')

  const ids = new Set([...ptos.keys(), ...delMes.keys(), ...pendiente.keys(), ...antes.keys()])
  const rubros = [...ids].map(id => {
    const porConfirmar = r2(pendiente.get(id)?.total || 0)
    const gastado = r2((delMes.get(id)?.total || 0) + porConfirmar)
    const habitual = promedio(antes, id)
    const monto = ptos.get(id) || null
    return {
      ...f.datosRubro({ id, rubro: arbol.porId.get(id) || null }), presupuesto: monto, solo_mes: soloMes.has(id), gastado, por_confirmar: porConfirmar,
      habitual, sugerido: habitual >= 1 ? redondear(habitual) : null,
      ...(monto ? evaluar({ presupuesto: monto, gastado, habitual, habitualHoy: parcial ? promedio(antesHoy, id) : dia ? habitual : 0, avance: dia / dias, alertaPct }) : {}),
    }
  }).filter(r => r.presupuesto || r.gastado || r.habitual >= 1)

  const con = rubros.filter(r => r.presupuesto)
  const sin = rubros.filter(r => !r.presupuesto)
  const suma = (lista, k) => r2(lista.reduce((a, r) => a + (r[k] || 0), 0))
  const recibido = f.sumarPorMes(filas.filter(x => x.mes === mes), tasas).get(mes)?.ingreso || 0
  const enDop = fuentes.map(x => ({ ...x, monto_dop: tasas.aDop(x.monto, x.moneda, mes) }))
  return {
    mes, parcial, futuro: mes > mesActual(), dia, dias, meses_base: base.length,
    rubros: con.sort((a, b) => ORDEN[a.estado] - ORDEN[b.estado] || a.queda / a.presupuesto - b.queda / b.presupuesto),
    sin_presupuesto: sin.sort((a, b) => b.gastado - a.gastado || b.habitual - a.habitual),
    total: {
      presupuesto: suma(con, 'presupuesto'), gastado: suma(con, 'gastado'), queda: r2(suma(con, 'presupuesto') - suma(con, 'gastado')), proyectado: suma(con, 'proyectado'), esperado: suma(con, 'esperado'),
      por_confirmar: suma(rubros, 'por_confirmar'), sin_presupuesto: suma(sin, 'gastado'), gasto: suma(rubros, 'gastado'),
    },
    ingresos: { fuentes: enDop, esperado: suma(enDop, 'monto_dop'), recibido: r2(recibido) },
    copiar_de: copiar, tasa: tasas.tasa(mes).valor,
  }
}
const ORDEN = { pasado: 0, riesgo: 1, bien: 2 }

/** Guarda un monto. Si vale para todos los meses, quita el propio del mes para que lo escrito sea lo que se ve. */
async function poner(tx, tabla, columna, valor, monto, { mes, soloMes, extra = {} }) {
  const periodo = soloMes ? mes : GENERAL
  const propio = (!soloMes || monto === null) && await tx.run(`DELETE FROM ${tabla} WHERE ${columna} = ? AND month = ? ${soloMes ? 'AND amount > 0' : ''}`, [valor, mes])
  if (monto === null) {
    // Quitar solo este mes un monto general: se guarda un cero propio que lo tapa.
    if (soloMes && !propio.affectedRows && await tx.get(`SELECT 1 AS hay FROM ${tabla} WHERE ${columna} = ? AND month = ?`, [valor, GENERAL])) monto = 0
  }
  if (monto === null) {
    if (!soloMes) await tx.run(`DELETE FROM ${tabla} WHERE ${columna} = ? AND month = ?`, [valor, GENERAL])
    return
  }
  const cols = [columna, 'month', 'amount', ...Object.keys(extra)]
  await tx.run(`INSERT INTO ${tabla} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})
                ON DUPLICATE KEY UPDATE ${cols.slice(2).map(c => `${c} = VALUES(${c})`).join(', ')}, updated_at = CURRENT_TIMESTAMP`, [valor, periodo, monto, ...Object.values(extra)])
}

/** Un monto vacío o en cero significa "sin presupuesto". */
const leerMonto = v => campo.numero(v, 'El monto', { min: 0, max: 1e9, opcional: true }) || null

/** PUT { mes, solo_mes, montos: [{ rubro_id, monto|null }] } */
async function guardarMontos(body = {}) {
  const mes = campo.mes(body.mes, 'mes')
  const soloMes = campo.booleano(body.solo_mes)
  if (!Array.isArray(body.montos) || !body.montos.length || body.montos.length > 200) throw new HttpError(400, 'Falta qué montos guardar')
  const arbol = await f.arbolCategorias()
  const montos = body.montos.map(m => {
    const id = campo.entero(m?.rubro_id, 'rubro_id')
    if (arbol.rubroDe(id)?.id !== id) throw new HttpError(400, 'El presupuesto se pone a una categoría principal que exista')
    return [id, leerMonto(m.monto)]
  })
  await db.transaction(async tx => {
    for (const [id, monto] of montos) {
      await poner(tx, 'tr_planned_expenses', 'categoria_id', id, monto, { mes, soloMes })
      // Un monto que quedó en una subcategoría (se movió de lugar) suma al rubro y no se ve: lo escrito aquí lo reemplaza.
      const conMonto = await tx.query('SELECT DISTINCT categoria_id AS id FROM tr_planned_expenses WHERE categoria_id <> ?', [id])
      for (const h of conMonto) if (arbol.rubroDe(h.id)?.id === id) await poner(tx, 'tr_planned_expenses', 'categoria_id', h.id, null, { mes, soloMes })
    }
  })
  return montos.length
}

/** PUT { mes, solo_mes, nombre, monto|null, moneda } */
async function guardarIngreso(body = {}) {
  const mes = campo.mes(body.mes, 'mes')
  const nombre = campo.texto(body.nombre, 'nombre', { max: 100 })
  const moneda = campo.opcion(body.moneda, 'moneda', ['DOP', 'USD'], { opcional: true }) || 'DOP'
  const monto = leerMonto(body.monto)
  await db.transaction(tx => poner(tx, 'tr_income_plan', 'source', nombre, monto, { mes, soloMes: campo.booleano(body.solo_mes), extra: { currency: moneda } }))
}

/**
 * Trae a `mes` los montos del último mes que los tuvo propios. No toca lo que ya
 * se puso solo para este mes.
 */
async function copiar(mes) {
  const de = await mesParaCopiar(mes)
  if (!de) throw new HttpError(409, 'No hay montos de un mes anterior que copiar')
  const n = await db.transaction(async tx => {
    let filas = 0
    for (const [tabla, columna, cols] of TABLAS) {
      const r = await tx.run(`INSERT INTO ${tabla} (month, ${columna}, ${cols}) SELECT ?, o.${columna}, ${cols} ${sqlPorCopiar(tabla, columna)}`, [mes, de, mes])
      filas += r.affectedRows
    }
    return filas
  })
  return { de, copiados: n }
}

module.exports = { presupuesto, evaluar, redondear, guardarMontos, guardarIngreso, copiar }
