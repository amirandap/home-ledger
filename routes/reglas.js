'use strict'
/** Reglas de categorización: "si el concepto contiene X, va en la categoría Y". */
const { Router } = require('express')
const db = require('../db')
const { campo, HttpError } = require('../lib/http')
const { invalidarReglas, aplicarReglas, reglasPara } = require('../lib/reglas')
const { escaparLike, AVISO_VIVO } = require('../lib/movimientos')

const router = Router()

// Todo lo que una regla puede categorizar: los movimientos y los avisos que siguen sin confirmar.
const CONCEPTOS = `(SELECT concepto, categoria_id, tipo FROM tr_movimientos UNION ALL SELECT concepto, categoria_id, tipo FROM tr_avisos WHERE ${AVISO_VIVO}) c`

async function leer(body, parcial, id = 0) {
  const set = {}
  const trae = k => !parcial || k in body
  if (trae('pattern')) {
    set.pattern = campo.texto(body.pattern, 'el texto a buscar', { max: 200 })
    if (set.pattern.length < 2) throw new HttpError(400, 'El texto a buscar necesita al menos 2 caracteres')
    if (await db.get('SELECT id FROM tr_cat_rules WHERE pattern = ? AND id <> ?', [set.pattern, id])) throw new HttpError(409, `Ya hay una regla para "${set.pattern}"`)
  }
  if (trae('categoria_id')) {
    set.categoria_id = campo.entero(body.categoria_id, 'la categoría')
    if (!(await db.get('SELECT id FROM tr_categorias WHERE id = ?', [set.categoria_id]))) throw new HttpError(400, 'Esa categoría no existe')
  }
  if ('prioridad' in body) set.prioridad = campo.entero(body.prioridad, 'la prioridad', { min: -1000, max: 1000 })
  if ('enabled' in body) set.enabled = campo.booleano(body.enabled) ? 1 : 0
  if ('plantilla_id' in body) {
    set.bill_template_id = campo.entero(body.plantilla_id, 'la factura', { opcional: true })
    if (set.bill_template_id && !(await db.get('SELECT id FROM tr_bill_templates WHERE id = ?', [set.bill_template_id]))) throw new HttpError(400, 'Esa factura no existe')
  }
  if (!Object.keys(set).length) throw new HttpError(400, 'No hay nada que cambiar')
  return set
}

// GET /api/reglas → [{ id, pattern, categoria_id, prioridad, enabled, plantilla_id, plantilla, coincidencias }]
router.get('/', async (_req, res) => {
  const [reglas, conceptos] = await Promise.all([
    db.query(`SELECT r.id, r.pattern, r.categoria_id, r.prioridad, r.enabled, r.bill_template_id AS plantilla_id, bt.name AS plantilla
                FROM tr_cat_rules r LEFT JOIN tr_bill_templates bt ON bt.id = r.bill_template_id ORDER BY r.prioridad DESC, r.pattern`),
    db.query(`SELECT UPPER(concepto) COLLATE utf8mb4_bin AS texto, COUNT(*) AS n FROM ${CONCEPTOS} WHERE COALESCE(concepto,'') <> '' GROUP BY texto`),
  ])
  res.json(reglas.map(r => {
    const p = r.pattern.trim().toUpperCase()
    return { ...r, enabled: !!r.enabled, coincidencias: p ? conceptos.reduce((a, x) => a + (x.texto.includes(p) ? x.n : 0), 0) : 0 }
  }))
})

// GET /api/reglas/para?concepto= — cuáles aplicarían a un concepto
router.get('/para', async (req, res) => res.json(await reglasPara(campo.texto(req.query.concepto, 'concepto', { max: 1000 }))))

// GET /api/reglas/coincidencias?pattern= → { n, sin_categoria, ejemplos } — a qué le daría un texto antes de guardarlo
router.get('/coincidencias', async (req, res) => {
  const texto = campo.texto(req.query.pattern, 'el texto a buscar', { max: 200 })
  // utf8mb4_bin: la regla distingue acentos, igual que reglasPara().
  const filas = await db.query(`
    SELECT concepto, COUNT(*) AS n, SUM(categoria_id IS NULL AND COALESCE(tipo,'') <> 'transferencia') AS sin_categoria
      FROM ${CONCEPTOS} WHERE UPPER(concepto) COLLATE utf8mb4_bin LIKE ? GROUP BY concepto ORDER BY n DESC`, [`%${escaparLike(texto.toUpperCase())}%`])
  res.json({ n: filas.reduce((a, f) => a + f.n, 0), sin_categoria: filas.reduce((a, f) => a + Number(f.sin_categoria), 0), ejemplos: filas.slice(0, 3).map(f => f.concepto) })
})

// POST /api/reglas { pattern, categoria_id, prioridad?, plantilla_id?, aplicar? } → { id, aplicados }
router.post('/', async (req, res) => {
  const set = await leer(req.body || {}, false)
  const r = await db.run(`INSERT INTO tr_cat_rules (${Object.keys(set).join(',')}) VALUES (${Object.keys(set).map(() => '?').join(',')})`, Object.values(set))
  invalidarReglas()
  const aplicados = campo.booleano(req.body.aplicar) ? (await aplicarReglas({ reglaId: r.insertId })).total : 0
  res.status(201).json({ id: r.insertId, aplicados })
})

// POST /api/reglas/aplicar?simular=1 — categoriza lo que no tiene categoría
router.post('/aplicar', async (req, res) => res.json(await aplicarReglas({ dryRun: campo.booleano(req.query.simular) })))

router.put('/:id', async (req, res) => {
  const id = campo.entero(req.params.id, 'id')
  const set = await leer(req.body || {}, true, id)
  const r = await db.run(`UPDATE tr_cat_rules SET ${Object.keys(set).map(k => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(set), id])
  if (!r.affectedRows) throw new HttpError(404, 'Esa regla no existe')
  invalidarReglas()
  res.json({ ok: true })
})

router.delete('/:id', async (req, res) => {
  const r = await db.run('DELETE FROM tr_cat_rules WHERE id = ?', [campo.entero(req.params.id, 'id')])
  if (!r.affectedRows) throw new HttpError(404, 'Esa regla no existe')
  invalidarReglas()
  res.json({ ok: true })
})

module.exports = router
