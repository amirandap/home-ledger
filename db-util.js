#!/usr/bin/env node
'use strict'
/**
 * Cambios masivos desde un script o la terminal. Todo es async: sin `await` el
 * proceso puede terminar antes de escribir. Haz un respaldo primero.
 *
 *   node db-util.js              lista los comandos
 *   const { catByConcepto } = require('./db-util')
 */
const db = require('./db')
const { TIPOS } = require('./lib/movimientos')
const { resolverCuenta } = require('./lib/cuentas')
const { conciliarAvisos, marcarSinLiquidar } = require('./lib/avisos')
const { vincularPago } = require('./lib/facturas')

const query = (sql, ...params) => db.query(sql, params)
/** Ejecuta un cambio. Devuelve cuántas filas afectó. */
const run = async (sql, ...params) => (await db.run(sql, params)).affectedRows

/** Id de la categoría con ese nombre y padre; la crea si no existe. */
async function upsertCat(nombre, padreId = null, color = '#64748b', icono = '') {
  const existe = await db.get('SELECT id FROM tr_categorias WHERE nombre = ? AND parent_id <=> ?', [nombre, padreId])
  return existe ? existe.id : (await db.run('INSERT INTO tr_categorias (nombre, parent_id, color, icono) VALUES (?,?,?,?)', [nombre, padreId, color, icono])).insertId
}

const cambiar = async (columna, valor, patron) =>
  (await db.run(`UPDATE tr_movimientos SET ${columna} = ? WHERE concepto LIKE ? AND NOT (${columna} <=> ?)`, [valor, patron, valor])).affectedRows

/** Categoriza los movimientos cuyo concepto cumple un patrón LIKE ('%texto%'). Devuelve cuántos cambió. */
async function catByConcepto(patron, categoriaId) {
  if (categoriaId !== null && !(await db.get('SELECT id FROM tr_categorias WHERE id = ?', [categoriaId]))) throw new Error(`No existe la categoría ${categoriaId}`)
  return cambiar('categoria_id', categoriaId, patron)
}

/** Cambia el tipo de los movimientos cuyo concepto cumple un patrón LIKE. Devuelve cuántos cambió. */
async function tipoByConcepto(patron, tipo) {
  if (!TIPOS.includes(tipo)) throw new Error(`tipo debe ser uno de: ${TIPOS.join(', ')}`)
  return cambiar('tipo', tipo, patron)
}

module.exports = { db, query, run, upsertCat, catByConcepto, tipoByConcepto, resolverCuenta, conciliarAvisos, marcarSinLiquidar, vincularPago }

// ── Terminal ────────────────────────────────────────────────────────────────

const limite = n => { const v = Number(n ?? 50); if (!Number.isInteger(v) || v < 1 || v > 5000) throw new Error('El límite debe ser un número entre 1 y 5000'); return v }
const conComodin = t => (/[%_]/.test(t) ? t : `%${t}%`)
const COLUMNAS = 'm.id, m.fecha, m.concepto, m.monto, m.moneda, m.banco, m.tipo, c.nombre AS categoria'
const DESDE = 'FROM tr_movimientos m LEFT JOIN tr_categorias c ON c.id = m.categoria_id'
const RECIENTES = "ORDER BY STR_TO_DATE(m.fecha,'%d/%m/%Y') DESC, m.id DESC LIMIT"
const CATEGORIAS = `SELECT c.id, c.nombre, p.nombre AS padre, (SELECT COUNT(*) FROM tr_movimientos m WHERE m.categoria_id = c.id) AS movimientos
                      FROM tr_categorias c LEFT JOIN tr_categorias p ON p.id = c.parent_id`

const COMANDOS = {
  'cat-list': { ayuda: 'todas las categorías', fn: () => query(`${CATEGORIAS} ORDER BY COALESCE(p.nombre, c.nombre), c.parent_id IS NOT NULL, c.nombre`) },
  'cat-find': { args: '<nombre>', ayuda: 'categorías que contienen ese texto', fn: nombre => query(`${CATEGORIAS} WHERE c.nombre LIKE ? ORDER BY c.nombre`, conComodin(nombre)) },
  search: { args: '<texto>', opcional: '[límite]', ayuda: 'movimientos por concepto', fn: (texto, n) => query(`SELECT ${COLUMNAS} ${DESDE} WHERE m.concepto LIKE ? ${RECIENTES} ${limite(n)}`, conComodin(texto)) },
  uncategorized: { opcional: '[límite]', ayuda: 'movimientos sin categoría', fn: n => query(`SELECT ${COLUMNAS} ${DESDE} WHERE m.categoria_id IS NULL AND COALESCE(m.tipo,'') <> 'transferencia' ${RECIENTES} ${limite(n)}`) },
  'set-cat': { args: '<patrón> <categoría>', ayuda: "categoriza por concepto, p. ej. '%uber%' 12", fn: async (patron, id) => `${await catByConcepto(patron, Number(id))} movimientos cambiados` },
  'set-tipo': { args: '<patrón> <tipo>', ayuda: TIPOS.join(' | '), fn: async (patron, tipo) => `${await tipoByConcepto(patron, tipo)} movimientos cambiados` },
}

function ayuda() {
  console.log('Uso: node db-util.js <comando>\n')
  for (const [nombre, c] of Object.entries(COMANDOS)) console.log(`  ${`${nombre} ${[c.args, c.opcional].filter(Boolean).join(' ')}`.padEnd(38)} ${c.ayuda}`)
  console.log("\n  <patrón> es un LIKE completo: '%texto%' lo busca en cualquier parte del concepto.")
}

async function cli([nombre, ...args]) {
  const c = COMANDOS[nombre]
  if (!c || args.length < (c.args?.split(' ').length || 0)) {
    ayuda()
    if (nombre) process.exitCode = 1
    return
  }
  const r = await c.fn(...args)
  if (typeof r === 'string') console.log(r)
  else if (r.length) console.table(r)
  else console.log('Sin resultados')
}

if (require.main === module) {
  cli(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1 }).finally(() => db.pool.end())
}
