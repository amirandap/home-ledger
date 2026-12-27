'use strict'
const { Router } = require('express')
const db = require('../db')
const config = require('../lib/config')
const { campo, HttpError } = require('../lib/http')
const { invalidarReglas } = require('../lib/reglas')
const { conDescendientes } = require('../lib/movimientos')

const router = Router()
const COLOR = /^#[0-9a-f]{6}$/i
const USOS = [['tr_movimientos', 'categoria_id'], ['tr_avisos', 'categoria_id'], ['tr_cat_rules', 'categoria_id'], ['tr_bill_templates', 'category_id'], ['tr_amazon_orders', 'categoria_id'], ['tr_amazon_items', 'categoria_id']]

async function leer(body = {}, parcial = false, id = null) {
  const set = {}
  if (!parcial || 'nombre' in body) set.nombre = campo.texto(body.nombre, 'nombre', { max: 80 })
  if ('color' in body && body.color) {
    if (!COLOR.test(body.color)) throw new HttpError(400, 'El color debe tener el formato #RRGGBB')
    set.color = body.color
  }
  if ('parent_id' in body) {
    set.parent_id = campo.entero(body.parent_id, 'parent_id', { opcional: true })
    if (set.parent_id) {
      const porId = new Map((await db.query('SELECT id, parent_id FROM tr_categorias')).map(c => [c.id, c]))
      if (!porId.has(set.parent_id)) throw new HttpError(400, 'La categoría padre no existe')
      if (id && conDescendientes(porId, id).includes(set.parent_id)) throw new HttpError(400, 'Una categoría no puede quedar dentro de sí misma')
    }
  }
  if (!Object.keys(set).length) throw new HttpError(400, 'No hay nada que cambiar')
  return set
}

/** Dos categorías con el mismo nombre en el mismo nivel no se distinguen al elegir. */
async function exigirNombreLibre(nombre, parent, id = 0) {
  if (await db.get('SELECT id FROM tr_categorias WHERE nombre = ? AND parent_id <=> ? AND id <> ?', [nombre, parent ?? null, id])) throw new HttpError(409, `Ya existe "${nombre}" en ese nivel`)
}

// GET /api/categorias → lista plana [{ id, nombre, parent_id, color, movimientos }]
router.get('/', async (_req, res) => {
  res.json(await db.query(`
    SELECT c.id, c.nombre, c.parent_id, c.color, (SELECT COUNT(*) FROM tr_movimientos m WHERE m.categoria_id = c.id) AS movimientos
      FROM tr_categorias c ORDER BY c.nombre`))
})

router.post('/', async (req, res) => {
  const set = await leer(req.body)
  await exigirNombreLibre(set.nombre, set.parent_id)
  const r = await db.run(`INSERT INTO tr_categorias (${Object.keys(set).join(',')}) VALUES (${Object.keys(set).map(() => '?').join(',')})`, Object.values(set))
  res.status(201).json(await db.get('SELECT id, nombre, parent_id, color, 0 AS movimientos FROM tr_categorias WHERE id = ?', [r.insertId]))
})

router.put('/:id', async (req, res) => {
  const id = campo.entero(req.params.id, 'id')
  const actual = await db.get('SELECT nombre, parent_id FROM tr_categorias WHERE id = ?', [id])
  if (!actual) throw new HttpError(404, 'Esa categoría no existe')
  const set = await leer(req.body, true, id)
  await exigirNombreLibre(set.nombre ?? actual.nombre, 'parent_id' in set ? set.parent_id : actual.parent_id, id)
  await db.run(`UPDATE tr_categorias SET ${Object.keys(set).map(k => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(set), id])
  res.json({ ok: true })
})

// DELETE /api/categorias/:id?destino= — pasa todo lo suyo a `destino` y la borra.
// Sin destino solo se borra si nada la usa. Su presupuesto no se traslada: se
// borra con ella, porque sumarlo al de otra categoría cambiaría un plan ajeno.
router.delete('/:id', async (req, res) => {
  const id = campo.entero(req.params.id, 'id')
  const destino = campo.entero(req.query.destino, 'destino', { opcional: true })
  const porId = new Map((await db.query('SELECT id, nombre, parent_id FROM tr_categorias')).map(c => [c.id, c]))
  const cat = porId.get(id)
  if (!cat) throw new HttpError(404, 'Esa categoría no existe')
  const papel = config.listar().valores.find(c => (c.tipo === 'rubro' && c.valor === id) || (c.tipo === 'rubros' && c.valor.includes(id)))
  if (papel) throw new HttpError(409, `"${cat.nombre}" se usa en Configuración (${papel.nombre}). Cambia ese ajuste primero.`)
  if (destino === id) throw new HttpError(400, 'Elige otra categoría como destino')
  if (destino && !porId.has(destino)) throw new HttpError(400, 'La categoría de destino no existe')

  const hijas = [...porId.values()].filter(c => c.parent_id === id)
  // Si el destino es una de sus subcategorías, las hijas suben un nivel: ponerlas dentro de él lo dejaría dentro de sí mismo.
  const nuevoPadre = !destino || conDescendientes(porId, id).includes(destino) ? cat.parent_id : destino
  if (!destino) {
    const usada = hijas.length || (await Promise.all(USOS.map(([t, c]) => db.get(`SELECT id FROM ${t} WHERE ${c} = ? LIMIT 1`, [id])))).some(Boolean)
    if (usada) throw new HttpError(409, `"${cat.nombre}" todavía se usa. Elige a qué categoría pasar lo suyo.`)
  }
  const repetida = hijas.find(h => [...porId.values()].some(c => c.id !== id && c.parent_id === nuevoPadre && c.id !== h.id && c.nombre.toLowerCase() === h.nombre.toLowerCase()))
  if (repetida) throw new HttpError(409, `Donde irían sus subcategorías ya hay una "${repetida.nombre}". Cámbiale el nombre o únelas primero.`)

  await db.transaction(async tx => {
    if (destino) {
      for (const [t, c] of USOS) await tx.run(`UPDATE ${t} SET ${c} = ? WHERE ${c} = ?`, [destino, id])
      await tx.run('UPDATE tr_categorias SET parent_id = ? WHERE parent_id = ?', [nuevoPadre, id])
    }
    await tx.run('DELETE FROM tr_planned_expenses WHERE categoria_id = ?', [id])
    await tx.run('DELETE FROM tr_categorias WHERE id = ?', [id])
  })
  invalidarReglas()
  res.json({ ok: true })
})

module.exports = router
