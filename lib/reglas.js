'use strict'
/** Reglas de categorización (tabla cat_rules) y nombre normalizado de comercios. */
const db = require('../db')

const TTL_MS = 5000
let cache = null
let cacheEn = 0

/** Llamar siempre que se modifique cat_rules. */
function invalidarReglas() { cache = null }

async function reglasActivas() {
  if (!cache || Date.now() - cacheEn > TTL_MS) {
    cache = await db.query(
      `SELECT id, pattern, categoria_id, bill_template_id FROM tr_cat_rules
        WHERE enabled = 1 ORDER BY prioridad DESC, LENGTH(pattern) DESC, id`)
    cacheEn = Date.now()
  }
  return cache
}

const coincide = (regla, texto) => { const p = regla.pattern.trim().toUpperCase(); return p !== '' && texto.includes(p) }

/** Reglas activas cuyo texto aparece en el concepto, la que gana primero. */
async function reglasPara(concepto) {
  if (!concepto) return []
  const texto = concepto.toUpperCase()
  return (await reglasActivas()).filter(r => coincide(r, texto))
}
const reglaPara = async concepto => (await reglasPara(concepto))[0] || null

// Un aviso ya conciliado no se ve en ninguna lista: manda el movimiento que lo cubrió.
const SIN_CATEGORIA = [['tr_movimientos', ''], ['tr_avisos', "AND estado = 'pendiente'"]]

/**
 * Pasa las reglas por los movimientos y avisos que no tienen categoría. Con
 * `reglaId`, solo esa. Nunca cambia lo que ya está categorizado.
 */
async function aplicarReglas({ reglaId, dryRun = false } = {}) {
  const reglas = (await reglasActivas()).filter(r => !reglaId || r.id === reglaId)
  const porRegla = new Map()
  let total = 0
  for (const [tabla, vivos] of SIN_CATEGORIA) {
    const filas = await db.query(`SELECT id, concepto FROM ${tabla} WHERE categoria_id IS NULL AND COALESCE(concepto,'') <> '' AND COALESCE(tipo,'') <> 'transferencia' ${vivos}`)
    const lotes = new Map()
    for (const f of filas) {
      const r = reglas.find(x => coincide(x, f.concepto.toUpperCase()))
      if (!r) continue
      if (!lotes.has(r.categoria_id)) lotes.set(r.categoria_id, [])
      lotes.get(r.categoria_id).push(f.id)
      porRegla.set(r.id, (porRegla.get(r.id) || 0) + 1)
      total++
    }
    if (dryRun) continue
    for (const [categoria, ids] of lotes) {
      for (let i = 0; i < ids.length; i += 1000) {
        const lote = ids.slice(i, i + 1000)
        await db.run(`UPDATE ${tabla} SET categoria_id = ? WHERE categoria_id IS NULL AND id IN (${lote.map(() => '?').join(',')})`, [categoria, ...lote])
      }
    }
  }
  return { total, porRegla: [...porRegla].map(([id, n]) => ({ id, n })) }
}

const SUFIJO_CIUDAD = /\s+(?:SANTO DOMINGO|STO\.?\s*DGO|DISTRITO NACI\w*|SANTIAGO|SAN PEDRO|LA VEGA|PUNTA CANA|BAVARO|LA ROMANA|BOCA CHICA|HIGÜEY|HIGUEY|SAN CRISTOB\w*|BONAO|MOCA|PUERTO PLATA|SAMANA|BARAHONA|SAN FRAN\w* DE MAC\w*|DO|DOM(?:INICAN\w*)?)\s*$/i

/** Quita ciudad, puntuación y espacios para que el mismo comercio agrupe junto. */
function normalizarConcepto(concepto) {
  if (!concepto) return null
  let s = concepto.toUpperCase().replace(/[,.]+/g, ' ').replace(/\s+/g, ' ').trim()
  for (let i = 0; i < 2; i++) s = s.replace(SUFIJO_CIUDAD, '').trim()
  return s
}

module.exports = { reglaPara, reglasPara, aplicarReglas, reglasActivas, invalidarReglas, normalizarConcepto }
