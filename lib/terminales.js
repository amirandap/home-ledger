'use strict'
/**
 * Qué tarjeta o nombre de banco pertenece a qué cuenta, y desde cuándo.
 *
 * Una tarjeta renovada es un terminal nuevo de la misma cuenta: solo una está
 * vigente a la vez. Una cuenta de ahorro usa el nombre del banco como terminal,
 * a propósito, porque sus líneas no traen número.
 */
const db = require('../db')
const { HttpError } = require('./http')
const { isoDeDmy, mesDe, sumarMeses, sqlISO } = require('./fechas')
const { terminales, invalidarCuentas, resolverCuenta, bancoCompatible, ultimos4 } = require('./cuentas')
const { conciliarAvisos } = require('./avisos')

const clave = t => String(t).trim().toLowerCase()
// 'Amazon' es el detalle de sus pedidos y 'Unknown' un estado que nadie reconoció: se corrige en el estado.
const NO_SON_TERMINALES = new Set(['', 'amazon', 'unknown'])

/** Cuánto hay en cada terminal que aparece en movimientos, estados y avisos (los ya conciliados son sus movimientos). */
async function uso() {
  const [movs, estados, avisos] = await Promise.all([
    db.query(`SELECT banco AS terminal, COUNT(*) AS n, MIN(${sqlISO('fecha')}) AS primero, MAX(${sqlISO('fecha')}) AS ultimo FROM tr_movimientos WHERE banco IS NOT NULL GROUP BY banco`),
    db.query("SELECT banco AS terminal, COUNT(*) AS n FROM tr_files WHERE file_type = 'estado' AND banco IS NOT NULL GROUP BY banco"),
    db.query(`SELECT terminal, tarjeta_cuenta, banco, COUNT(*) AS n, MIN(${sqlISO('fecha')}) AS primero, MAX(${sqlISO('fecha')}) AS ultimo
                FROM tr_avisos WHERE estado IN ('pendiente', 'sin_liquidar') AND (cuenta_id IS NULL OR terminal IS NOT NULL) GROUP BY terminal, tarjeta_cuenta, banco`),
  ])
  const out = new Map()
  const en = terminal => {
    if (!out.has(clave(terminal))) out.set(clave(terminal), { terminal, movimientos: 0, estados: 0, avisos: 0, primero: null, ultimo: null, banco: null })
    return out.get(clave(terminal))
  }
  const rango = (t, x) => {
    if (x.primero && (!t.primero || x.primero < t.primero)) t.primero = x.primero
    if (x.ultimo && (!t.ultimo || x.ultimo > t.ultimo)) t.ultimo = x.ultimo
  }
  for (const m of movs) { const t = en(m.terminal); t.movimientos += m.n; rango(t, m) }
  for (const e of estados) en(e.terminal).estados += e.n
  for (const a of avisos) {
    // El correo trae solo los últimos 4: si esa tarjeta ya se conoce por un estado, es la misma.
    const u4 = ultimos4(a.tarjeta_cuenta)
    const conocido = !a.terminal && u4 && [...out.values()].find(t => ultimos4(t.terminal) === u4)
    const nombre = a.terminal || (conocido ? conocido.terminal : u4 ? `TARJETA-${u4}` : a.banco)
    if (!nombre) continue
    const t = en(nombre)
    t.avisos += a.n
    t.banco = a.banco
    rango(t, a)
  }
  return out
}

/** La única cuenta a la que se parece un terminal suelto, o null. */
function sugerir({ terminal, banco }, asignados) {
  const candidatas = ultimos4(terminal)
    ? asignados.filter(t => t.cuenta_tipo === 'tarjeta' && (/^tarjeta-/i.test(terminal) ? banco && bancoCompatible(banco, t.banco_nombre) : t.terminal.split('-')[0].toLowerCase() === terminal.split('-')[0].toLowerCase()))
    : asignados.filter(t => t.cuenta_tipo !== 'tarjeta' && t.banco_nombre && bancoCompatible(terminal, t.banco_nombre))
  const ids = [...new Set(candidatas.map(t => t.cuenta_id))]
  return ids.length === 1 ? ids[0] : null
}

async function listar() {
  const [asignados, usos] = await Promise.all([terminales(), uso()])
  const mapeados = new Set(asignados.map(t => clave(t.terminal)))
  return {
    terminales: asignados.map(t => {
      const u = { ...(usos.get(clave(t.terminal)) || { movimientos: 0, estados: 0, avisos: 0, primero: null, ultimo: null }) }
      delete u.banco
      return { ...u, terminal: t.terminal, cuenta_id: t.cuenta_id, vigente: !!t.vigente, desde: t.desde || null, hasta: t.hasta || null }
    }),
    sin_asignar: [...usos.values()].filter(t => !mapeados.has(clave(t.terminal)) && !NO_SON_TERMINALES.has(clave(t.terminal)))
      .map(t => ({ ...t, es_tarjeta: !!ultimos4(t.terminal), sugerida: sugerir(t, asignados) }))
      .sort((a, b) => b.movimientos - a.movimientos || b.avisos - a.avisos),
  }
}

/** Vuelve a leer los avisos que un cambio de terminal pudo mover de cuenta. */
async function reubicarAvisos(terminal) {
  const filas = await db.query('SELECT id, banco, tarjeta_cuenta, terminal, cuenta_id, fecha FROM tr_avisos WHERE cuenta_id IS NULL OR terminal = ?', [terminal])
  let n = 0
  for (const a of filas) {
    const c = await resolverCuenta({ banco: a.banco, tarjetaCuenta: a.tarjeta_cuenta || a.terminal, fechaCorte: isoDeDmy(a.fecha) })
    if (c.cuentaId === a.cuenta_id && (!c.cuentaId || c.terminal === a.terminal)) continue
    await db.run('UPDATE tr_avisos SET cuenta_id = ?, terminal = COALESCE(?, terminal) WHERE id = ?', [c.cuentaId, c.terminal, a.id])
    n++
  }
  return n
}

/** Una tarjeta que se queda sin terminal vigente vuelve al más reciente que tenga. */
async function restaurarVigente(cuentaId) {
  const suyos = await db.query("SELECT bc.* FROM tr_banco_cuenta bc JOIN tr_cuentas c ON c.id = bc.cuenta_id WHERE bc.cuenta_id = ? AND c.tipo = 'tarjeta'", [cuentaId])
  if (!suyos.length || suyos.some(t => t.vigente)) return
  const ultimo = suyos.reduce((a, b) => ((b.hasta || '') > (a.hasta || '') ? b : a))
  await db.run('UPDATE tr_banco_cuenta SET vigente = 1, hasta = NULL WHERE banco = ?', [ultimo.banco])
}

async function trasCambiar(terminal, cuentaAnterior) {
  if (cuentaAnterior) await restaurarVigente(cuentaAnterior)
  invalidarCuentas()
  if (await reubicarAvisos(terminal)) await conciliarAvisos()
}

/**
 * Pone un terminal en una cuenta. Sin `vigencia` la deduce de sus movimientos: si
 * son más nuevos que los de la tarjeta vigente, la reemplaza; si no, es una vieja.
 *
 * @param {{vigente: boolean, desde: string|null, hasta: string|null}} [vigencia]
 * @returns {{terminal, cuenta_id, vigente, desde, hasta, reemplaza: string[]}}
 */
async function asignar(terminal, cuentaId, vigencia = null) {
  const cuenta = await db.get('SELECT * FROM tr_cuentas WHERE id = ?', [cuentaId])
  if (!cuenta) throw new HttpError(404, 'Esa cuenta no existe')
  const hermanos = (await terminales()).filter(t => t.cuenta_id === cuenta.id && clave(t.terminal) !== clave(terminal))
  const activos = cuenta.tipo === 'tarjeta' ? hermanos.filter(t => t.vigente) : []
  const antes = await db.get('SELECT cuenta_id FROM tr_banco_cuenta WHERE banco = ?', [terminal])

  let v = vigencia
  if (!v) {
    const usos = activos.length ? await uso() : new Map()
    const mio = usos.get(clave(terminal))
    const previo = activos.map(t => usos.get(clave(t.terminal))?.ultimo || '').sort().pop()
    v = !activos.length ? { vigente: true, desde: null, hasta: null }
      : mio?.ultimo && mio.ultimo < previo ? { vigente: false, desde: mesDe(mio.primero), hasta: mesDe(mio.ultimo) }
        : { vigente: true, desde: mio?.primero ? mesDe(mio.primero) : null, hasta: null }
  }
  if (v.desde && v.hasta && v.desde > v.hasta) throw new HttpError(400, 'La tarjeta no puede terminar antes de empezar')

  await db.transaction(async tx => {
    await tx.run(`INSERT INTO tr_banco_cuenta (banco, cuenta_id, vigente, desde, hasta) VALUES (?, ?, ?, ?, ?)
                  ON DUPLICATE KEY UPDATE cuenta_id = VALUES(cuenta_id), vigente = VALUES(vigente), desde = VALUES(desde), hasta = VALUES(hasta)`,
    [terminal, cuenta.id, v.vigente ? 1 : 0, v.desde, v.hasta])
    if (!v.vigente) return
    for (const t of activos) {
      const fin = v.desde && sumarMeses(v.desde, -1)
      await tx.run('UPDATE tr_banco_cuenta SET vigente = 0, hasta = ? WHERE banco = ?', [t.hasta || (fin && t.desde && t.desde > fin ? t.desde : fin), t.terminal])
    }
  })
  await trasCambiar(terminal, antes && antes.cuenta_id !== cuenta.id ? antes.cuenta_id : null)
  return { terminal, cuenta_id: cuenta.id, ...v, reemplaza: v.vigente ? activos.map(t => t.terminal) : [] }
}

/** Suelta un terminal. Sus movimientos quedan, pero ya no cuentan en ninguna cuenta. */
async function quitar(terminal) {
  const t = await db.get('SELECT cuenta_id FROM tr_banco_cuenta WHERE banco = ?', [terminal])
  if (!t) throw new HttpError(404, 'Ese terminal no está asignado a ninguna cuenta')
  await db.run('DELETE FROM tr_banco_cuenta WHERE banco = ?', [terminal])
  await trasCambiar(terminal, t.cuenta_id)
}

module.exports = { listar, asignar, quitar, clave }
