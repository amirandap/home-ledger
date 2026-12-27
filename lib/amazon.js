'use strict'
/**
 * Pedidos de Amazon: el detalle detrás de los cargos del banco.
 *
 * El cargo dice "AMAZON MKTPL US$84"; el pedido dice que fueron unos filtros y un
 * libro. Al emparejarlos, el detalle SUSTITUYE al cargo: los artículos entran como
 * gastos (movimientos con banco 'Amazon', uno por artículo) y el cargo pasa a
 * transferencia. Así cada compra cuenta una sola vez y con su categoría.
 *
 *   amazon_matches              qué cargos cubren un pedido (un pedido se cobra por envío);
 *                               match_type guarda el tipo que tenía el cargo, para devolvérselo
 *   amazon_items.movimiento_id  el gasto del artículo, si está contando
 *
 * Un pedido sin cargo no cuenta, salvo que se pida (pagado con saldo de regalo o
 * con una tarjeta que no está acá). Los importados antes de 2026-12 cuentan desde
 * que se importaron y sus cargos se ocultaron en bloque; por eso existen pedidos
 * que cuentan sin cargo y cargos ocultos sin pedido, y se pueden corregir.
 */
const { parse } = require('csv-parse/sync')
const db = require('../db')
const config = require('./config')
const { HttpError } = require('./http')
const { r2, cargarTasas } = require('./dinero')
const { isoDeDmy, dmyDeIso, esISO, diasEntre, sumarDias, mesDe, sqlISO } = require('./fechas')
const { JOIN_CUENTA, SQL_CUENTA } = require('./cuentas')
const { arbolCategorias } = require('./finanzas')
const { reglaPara } = require('./reglas')

const BANCO = 'Amazon'
const PREFIJO = 'AMZN- '
const LOTE = 500

const signos = lista => lista.map(() => '?').join(',')
const importeDe = i => r2((i.item_total || 0) + (i.item_tax || 0))

// ── Lectura ─────────────────────────────────────────────────────────────────

/** Condición SQL: movimientos del banco que son cobros de Amazon. */
function sqlCargo() {
  const textos = config.valor('comercios.amazon')
  if (!textos.length) return { sql: '1 = 0', args: [] }
  return {
    sql: `m.banco IS NOT NULL AND m.banco <> '${BANCO}' AND (${textos.map(() => 'UPPER(m.concepto) LIKE ?').join(' OR ')})`,
    args: textos.map(t => `%${t.toUpperCase().replace(/[\\%_]/g, c => `\\${c}`)}%`),
  }
}

const CAMPOS_CARGO = `m.id, m.fecha, m.concepto, m.monto, m.moneda, m.tipo, m.categoria_id, m.banco, bc.cuenta_id, ${SQL_CUENTA} AS cuenta`
const cargo = m => ({ id: m.id, fecha: isoDeDmy(m.fecha), concepto: m.concepto, monto: m.monto, moneda: m.moneda || 'DOP', cuenta: m.cuenta })

/** Cobros de Amazon que todavía no son de ningún pedido. */
async function cargosLibres() {
  const c = sqlCargo()
  return db.query(`SELECT ${CAMPOS_CARGO} FROM tr_movimientos m ${JOIN_CUENTA}
                    WHERE ${c.sql} AND NOT EXISTS (SELECT 1 FROM tr_amazon_matches x WHERE x.movimiento_id = m.id)
                    ORDER BY ${sqlISO('m.fecha')} DESC, m.id DESC`, c.args)
}

/** Pedidos con sus artículos y sus cargos, del más reciente al más viejo. */
async function cargarPedidos(id) {
  const donde = id ? 'WHERE o.id = ?' : ''
  const args = id ? [id] : []
  const [pedidos, articulos, cargos] = await Promise.all([
    db.query(`SELECT o.id, o.order_id, o.order_date, o.total_amount, o.currency, o.status FROM tr_amazon_orders o ${donde} ORDER BY o.order_date DESC, o.id DESC`, args),
    db.query(`SELECT i.*, m.monto AS mov_monto, m.categoria_id AS mov_categoria FROM tr_amazon_items i JOIN tr_amazon_orders o ON o.id = i.amazon_order_id
                LEFT JOIN tr_movimientos m ON m.id = i.movimiento_id ${donde} ORDER BY i.id`, args),
    db.query(`SELECT x.amazon_order_id, ${CAMPOS_CARGO} FROM tr_amazon_matches x JOIN tr_amazon_orders o ON o.id = x.amazon_order_id
                JOIN tr_movimientos m ON m.id = x.movimiento_id ${JOIN_CUENTA} ${donde} ORDER BY ${sqlISO('m.fecha')}`, args),
  ])
  const porId = new Map(pedidos.map(o => [o.id, {
    id: o.id, numero: o.order_id, fecha: o.order_date, moneda: o.currency || 'USD', cancelado: /cancel/i.test(o.status || ''), total: o.total_amount, articulos: [], cargos: [],
  }]))
  for (const i of articulos) {
    porId.get(i.amazon_order_id).articulos.push({
      id: i.id, nombre: i.product_name, cantidad: i.quantity || 1, enviado: esISO(i.ship_date) ? i.ship_date : null, movimiento_id: i.movimiento_id ?? null,
      // Mientras cuenta como gasto manda su movimiento: es lo que se edita en el resto de la app.
      importe: i.movimiento_id ? r2(Math.abs(i.mov_monto)) : importeDe(i), categoria_id: (i.movimiento_id ? i.mov_categoria : i.categoria_id) ?? null,
    })
  }
  for (const c of cargos) porId.get(c.amazon_order_id).cargos.push(cargo(c))
  return [...porId.values()].map(p => {
    const total = p.articulos.length ? r2(p.articulos.reduce((a, i) => a + i.importe, 0)) : p.total
    return { ...p, total, cuenta: p.articulos.some(i => i.movimiento_id), sin_categoria: p.articulos.filter(i => !i.categoria_id).length }
  })
}

async function uno(id) {
  const [p] = await cargarPedidos(id)
  if (!p) throw new HttpError(404, 'Ese pedido no existe')
  return p
}

const porEmparejar = p => !p.cancelado && !p.cargos.length && p.total > 0

const VISTAS = {
  emparejar: porEmparejar,
  categoria: p => !p.cancelado && p.sin_categoria > 0,
  todos: () => true,
}

async function listar({ vista = 'todos', anio } = {}) {
  const [pedidos, libres] = await Promise.all([cargarPedidos(), cargosLibres()])
  const sumas = {}
  for (const p of pedidos) if (!p.cancelado) sumas[p.moneda] = r2((sumas[p.moneda] || 0) + p.total)
  return {
    resumen: {
      pedidos: pedidos.length, articulos: pedidos.reduce((a, p) => a + p.articulos.length, 0), sumas,
      por_emparejar: pedidos.filter(VISTAS.emparejar).length, sin_categoria: pedidos.filter(VISTAS.categoria).length,
      cargos: libres.length, cargos_ocultos: libres.filter(m => m.tipo === 'transferencia').length,
      anios: [...new Set(pedidos.map(p => p.fecha.slice(0, 4)))],
    },
    rows: pedidos.filter(p => VISTAS[vista](p) && (!anio || p.fecha.startsWith(anio))),
  }
}

/** Los cargos sin pedido, con la forma de las filas de /api/movimientos. */
async function cargosSinPedido() {
  const [filas, arbol] = await Promise.all([cargosLibres(), arbolCategorias()])
  return filas.map(m => {
    const rubro = arbol.rubroDe(m.categoria_id)
    const propia = arbol.porId.get(m.categoria_id)
    return {
      ...cargo(m), terminal: m.banco, tipo: m.tipo || null, categoria: rubro?.nombre ?? null, color: rubro?.color ?? null,
      sub_categoria: propia && propia !== rubro ? propia.nombre : null, oculto: m.tipo === 'transferencia',
    }
  })
}

// ── Emparejar ───────────────────────────────────────────────────────────────

const mismoMonto = (c, monto, moneda) => (c.moneda || 'DOP') === moneda && c.monto < 0 && Math.abs(-c.monto - monto) < 0.011

/** Partes en que se pudo cobrar un pedido: una por fecha de envío. */
function envios(p) {
  const out = new Map()
  for (const i of p.articulos) if (i.enviado) out.set(i.enviado, r2((out.get(i.enviado) || 0) + i.importe))
  const suma = r2([...out.values()].reduce((a, b) => a + b, 0))
  return out.size > 1 && Math.abs(suma - p.total) < 0.011 ? [...out].map(([fecha, monto]) => ({ fecha, monto })) : []
}

/**
 * Propone qué cargo paga cada pedido: mismo monto exacto, dentro de la ventana y
 * empezando por los de fechas más cercanas. Lo que no calza entero se intenta por
 * envíos, y solo vale si aparecen todos. Función pura.
 */
function proponer(pedidos, cargos, ventanaDias) {
  const usados = new Set()
  const pares = []
  const dias = (desde, c) => diasEntre(desde, c.iso)
  const enVentana = d => d >= -1 && d <= ventanaDias // un cargo puede salir con fecha del día anterior
  const libres = cargos.map(c => ({ ...c, iso: isoDeDmy(c.fecha) })).filter(c => c.iso)

  const enteros = pedidos.flatMap(p => libres.filter(c => mismoMonto(c, p.total, p.moneda) && enVentana(dias(p.fecha, c))).map(c => ({ p, c, d: Math.abs(dias(p.fecha, c)) })))
  const listos = new Set()
  for (const { p, c } of enteros.sort((a, b) => a.d - b.d || a.p.id - b.p.id)) {
    if (listos.has(p.id) || usados.has(c.id)) continue
    listos.add(p.id)
    usados.add(c.id)
    pares.push({ pedido: p, cargos: [c] })
  }
  for (const p of pedidos) {
    if (listos.has(p.id)) continue
    const partes = envios(p)
    const elegidos = []
    for (const e of partes) {
      const c = libres.filter(x => !usados.has(x.id) && !elegidos.includes(x) && mismoMonto(x, e.monto, p.moneda) && enVentana(dias(e.fecha, x)))
        .sort((a, b) => Math.abs(dias(e.fecha, a)) - Math.abs(dias(e.fecha, b)))[0]
      if (!c) break
      elegidos.push(c)
    }
    if (!partes.length || elegidos.length < partes.length) continue
    elegidos.forEach(c => usados.add(c.id))
    pares.push({ pedido: p, cargos: elegidos })
  }
  return pares
}

/** Lo que se emparejaría ahora mismo. No escribe. */
async function sugerencias() {
  const [pedidos, libres] = await Promise.all([cargarPedidos(), cargosLibres()])
  const pendientes = pedidos.filter(porEmparejar)
  const pares = proponer(pendientes, libres, config.valor('amazon.ventana_dias'))
  return {
    pares: pares.map(({ pedido: p, cargos }) => ({ id: p.id, numero: p.numero, fecha: p.fecha, total: p.total, moneda: p.moneda, articulos: p.articulos.map(i => i.nombre), cuenta: p.cuenta, cargos: cargos.map(cargo) })),
    sin_cargo: pendientes.length - pares.length,
  }
}

/** Cargos libres que podrían completar un pedido, los de monto más parecido primero. */
async function candidatos(id) {
  const [p, libres, tasas] = await Promise.all([uno(id), cargosLibres(), cargarTasas()])
  const enDop = (monto, moneda, fecha) => tasas.aDop(Math.abs(monto), moneda, mesDe(fecha))
  const falta = Math.max(enDop(p.total, p.moneda, p.fecha) - p.cargos.reduce((a, c) => a + enDop(c.monto, c.moneda, c.fecha), 0), 0)
  const desde = sumarDias(p.fecha, -1)
  const hasta = sumarDias(p.fecha, config.valor('amazon.ventana_dias'))
  return libres.filter(m => m.monto < 0).map(cargo).filter(c => c.fecha >= desde && c.fecha <= hasta)
    .map(c => ({ c, d: Math.abs(enDop(c.monto, c.moneda, c.fecha) - falta) }))
    .sort((a, b) => a.d - b.d).slice(0, 10).map(x => x.c)
}

/** Da de alta los artículos de un pedido como gastos. */
async function contarArticulos(tx, pedido, categoriaDelCargo) {
  const articulos = await tx.query('SELECT id, product_name, item_total, item_tax, categoria_id, movimiento_id FROM tr_amazon_items WHERE amazon_order_id = ? ORDER BY id', [pedido.id])
  const vistos = new Map()
  for (const i of articulos) {
    const importe = importeDe(i)
    // Dos artículos iguales en un pedido chocarían con el UNIQUE de movimientos.
    const clave = `${i.product_name.slice(0, 100)}|${importe}`
    const n = (vistos.get(clave) || 0) + 1
    vistos.set(clave, n)
    if (i.movimiento_id || !(importe > 0)) continue
    const r = await tx.run(
      `INSERT INTO tr_movimientos (fecha, fecha_us, concepto, concepto_norm, monto, moneda, banco, tarjeta_cuenta, tipo, categoria_id, origen) VALUES (?, ?, ?, 'AMAZON', ?, ?, '${BANCO}', ?, 'gasto', ?, 'amazon')`,
      [dmyDeIso(pedido.order_date), pedido.order_date, `${PREFIJO}${n > 1 ? `(${n}) ` : ''}${i.product_name.slice(0, 194)}`, -importe, pedido.currency || 'USD', pedido.order_id, i.categoria_id ?? categoriaDelCargo])
    await tx.run('UPDATE tr_amazon_items SET movimiento_id = ? WHERE id = ?', [r.insertId, i.id])
  }
  // Los que ya contaban sin categoría: que emparejar no deje sin clasificar un gasto que lo estaba.
  if (categoriaDelCargo) await tx.run('UPDATE tr_movimientos m JOIN tr_amazon_items i ON i.movimiento_id = m.id SET m.categoria_id = ? WHERE i.amazon_order_id = ? AND m.categoria_id IS NULL', [categoriaDelCargo, pedido.id])
}

/** Quita los gastos de un pedido. La categoría que se les puso a mano queda en el artículo. */
async function dejarDeContar(tx, pedido, categoriaDelCargo) {
  await tx.run(`UPDATE tr_amazon_items i JOIN tr_movimientos m ON m.id = i.movimiento_id SET i.categoria_id = m.categoria_id
                 WHERE i.amazon_order_id = ? AND m.categoria_id IS NOT NULL AND NOT (m.categoria_id <=> ?)`, [pedido.id, categoriaDelCargo])
  await tx.run(`DELETE m FROM tr_movimientos m JOIN tr_amazon_items i ON i.movimiento_id = m.id WHERE i.amazon_order_id = ? AND m.banco = '${BANCO}'`, [pedido.id])
}

/**
 * Antes de borrar cargos (m cumple `donde`): los pedidos que se quedan sin ninguno
 * dejan de contar. Si no, al reimportar el estado sumarían el cargo y sus artículos.
 */
async function soltarCargos(tx, donde, args) {
  const pedidos = await tx.query(`
    SELECT x.amazon_order_id AS id, MAX(m.categoria_id) AS categoria
      FROM tr_amazon_matches x JOIN tr_movimientos m ON m.id = x.movimiento_id AND ${donde}
     WHERE NOT EXISTS (SELECT 1 FROM tr_amazon_matches o JOIN tr_movimientos n ON n.id = o.movimiento_id AND NOT (${donde.replace(/^m\./, 'n.')}) WHERE o.amazon_order_id = x.amazon_order_id)
     GROUP BY x.amazon_order_id`, [...args, ...args])
  for (const p of pedidos) await dejarDeContar(tx, p, p.categoria)
}

/**
 * Fija qué cargos paga cada pedido. `cargos` es la lista completa: lo que falte
 * se separa y recupera su tipo. Sin cargos, `contar` dice si el pedido suma; si
 * no viene, suma solo cuando su cargo vuelve a quedar oculto.
 *
 * @param {{ id: number, cargos: number[], contar?: boolean }[]} pares
 */
async function fijarCargos(pares) {
  await db.transaction(async tx => {
    for (const { id, cargos, contar } of pares) {
      const pedido = await tx.get('SELECT id, order_id, order_date, currency FROM tr_amazon_orders WHERE id = ? FOR UPDATE', [id])
      if (!pedido) throw new HttpError(404, 'Ese pedido no existe')
      const antes = await tx.query('SELECT id, movimiento_id AS cargo, match_type AS tipo FROM tr_amazon_matches WHERE amazon_order_id = ?', [id])
      const salen = antes.filter(x => !cargos.includes(x.cargo))
      for (const x of salen) {
        await tx.run('DELETE FROM tr_amazon_matches WHERE id = ?', [x.id])
        await tx.run("UPDATE tr_movimientos SET tipo = ? WHERE id = ? AND tipo = 'transferencia'", [x.tipo === 'transferencia' ? x.tipo : 'gasto', x.cargo])
      }
      for (const c of cargos.filter(k => !antes.some(x => x.cargo === k))) {
        const m = await tx.get('SELECT id, monto, banco, tipo FROM tr_movimientos WHERE id = ? FOR UPDATE', [c])
        if (!m || m.banco === BANCO) throw new HttpError(404, 'Ese cargo no existe')
        if (!(m.monto < 0)) throw new HttpError(400, 'Una devolución no puede pagar un pedido')
        if (await tx.get('SELECT id FROM tr_amazon_matches WHERE movimiento_id = ?', [c])) throw new HttpError(409, 'Ese cargo ya es de otro pedido')
        await tx.run('INSERT INTO tr_amazon_matches (amazon_order_id, movimiento_id, match_type) VALUES (?, ?, ?)', [id, c, m.tipo || 'gasto'])
        await tx.run("UPDATE tr_movimientos SET tipo = 'transferencia' WHERE id = ?", [c])
      }

      const suyos = cargos.length ? cargos : antes.map(x => x.cargo)
      const deCargo = suyos.length ? (await tx.get(`SELECT MAX(categoria_id) AS c FROM tr_movimientos WHERE id IN (${signos(suyos)})`, suyos)).c : null
      const suma = cargos.length > 0 || (contar ?? (salen.length > 0 && salen.every(x => x.tipo === 'transferencia')))
      if (suma) await contarArticulos(tx, pedido, cargos.length ? deCargo : null)
      else await dejarDeContar(tx, pedido, deCargo)
    }
  })
}

/** Cargos ocultos en bloque que no son de ningún pedido: mientras sigan así, ese gasto no aparece en ningún lado. */
async function contarCargos(ids, contar) {
  const c = sqlCargo()
  const r = await db.run(`UPDATE tr_movimientos m SET m.tipo = ? WHERE m.id IN (${signos(ids)}) AND COALESCE(m.tipo,'') ${contar ? '=' : '<>'} 'transferencia' AND ${c.sql}
                            AND NOT EXISTS (SELECT 1 FROM tr_amazon_matches x WHERE x.movimiento_id = m.id)`, [contar ? 'gasto' : 'transferencia', ...ids, ...c.args])
  return r.affectedRows
}

async function categorizar(ids, categoriaId) {
  if (categoriaId && !(await db.get('SELECT id FROM tr_categorias WHERE id = ?', [categoriaId]))) throw new HttpError(400, 'Esa categoría no existe')
  return db.transaction(async tx => {
    const r = await tx.run(`UPDATE tr_amazon_items SET categoria_id = ? WHERE id IN (${signos(ids)})`, [categoriaId, ...ids])
    await tx.run(`UPDATE tr_movimientos m JOIN tr_amazon_items i ON i.movimiento_id = m.id SET m.categoria_id = ? WHERE i.id IN (${signos(ids)})`, [categoriaId, ...ids])
    return r.affectedRows
  })
}

// ── Importar ────────────────────────────────────────────────────────────────

const monto = s => Math.abs(Number(String(s || '').replace(/[^0-9.]/g, '')) || 0)
const primero = (fila, ...columnas) => columnas.map(c => fila[c]).find(v => v !== undefined && v !== '')

/**
 * CSV "Order History" de Amazon → Map(número de pedido → pedido). Una fila es un
 * artículo; el total del pedido es la suma de sus filas.
 */
function leerCsv(buffer) {
  let filas
  try {
    filas = parse(buffer.toString('utf8'), { columns: true, bom: true, skip_empty_lines: true, relax_column_count: true, relax_quotes: true })
  } catch {
    throw new HttpError(400, 'Ese archivo no es un CSV que se pueda leer')
  }
  if (!filas.length || !('Order ID' in filas[0]) || !('Product Name' in filas[0])) {
    throw new HttpError(400, 'No es el historial de pedidos de Amazon: faltan las columnas "Order ID" y "Product Name"')
  }
  const pedidos = new Map()
  let omitidos = 0
  for (const f of filas) {
    const numero = (f['Order ID'] || '').trim()
    const fecha = (f['Order Date'] || '').slice(0, 10)
    const total = r2(monto(primero(f, 'Total Amount', 'Total Owed')))
    const nombre = (f['Product Name'] || '').trim()
    if (!numero || !esISO(fecha) || !nombre || !total) { omitidos++; continue }
    if (!pedidos.has(numero)) pedidos.set(numero, { numero, fecha, moneda: (f.Currency || 'USD').trim().slice(0, 10), estado: null, articulos: [] })
    const p = pedidos.get(numero)
    p.estado = (f['Order Status'] || '').trim().slice(0, 50) || p.estado
    const impuesto = Math.min(r2(monto(f['Shipment Item Subtotal Tax'])), total)
    const enviado = (f['Ship Date'] || '').slice(0, 10)
    p.articulos.push({
      asin: (f.ASIN || '').trim().slice(0, 20), nombre, cantidad: Math.round(monto(primero(f, 'Original Quantity', 'Quantity'))) || 1, unitario: monto(f['Unit Price']),
      neto: r2(total - impuesto), impuesto, enviado: esISO(enviado) ? enviado : null,
    })
  }
  return { pedidos, omitidos }
}

const claveArticulo = (asin, nombre) => `${asin || ''}|${nombre}`

/** Suma lo que falte. Se puede volver a subir el mismo archivo o uno más nuevo sin duplicar. */
async function importar(buffer) {
  const { pedidos, omitidos } = leerCsv(buffer)
  const numeros = [...pedidos.keys()]
  let nuevos = 0
  let repetidos = 0
  const articulos = []

  await db.transaction(async tx => {
    for (let i = 0; i < numeros.length; i += LOTE) {
      const lote = numeros.slice(i, i + LOTE)
      const antes = new Set((await tx.query(`SELECT order_id FROM tr_amazon_orders WHERE order_id IN (${signos(lote)})`, lote)).map(o => o.order_id))
      nuevos += lote.length - antes.size
      const filas = lote.map(n => { const p = pedidos.get(n); return [n, p.fecha, r2(p.articulos.reduce((a, x) => a + x.neto + x.impuesto, 0)), p.moneda, p.estado] })
      await tx.run(`INSERT INTO tr_amazon_orders (order_id, order_date, total_amount, currency, status) VALUES ${filas.map(() => '(?,?,?,?,?)').join(',')}
                    ON DUPLICATE KEY UPDATE total_amount = VALUES(total_amount), status = VALUES(status)`, filas.flat())
      const ids = new Map((await tx.query(`SELECT id, order_id FROM tr_amazon_orders WHERE order_id IN (${signos(lote)})`, lote)).map(o => [o.order_id, o.id]))

      // Un pedido puede traer dos veces el mismo producto (dos envíos): se compara por cantidad de filas.
      const guardados = new Map()
      for (const x of await tx.query(`SELECT id, amazon_order_id, asin, product_name, ship_date FROM tr_amazon_items WHERE amazon_order_id IN (${signos([...ids.values()])}) ORDER BY id`, [...ids.values()])) {
        const k = `${x.amazon_order_id}|${claveArticulo(x.asin, x.product_name)}`
        guardados.set(k, [...(guardados.get(k) || []), x])
      }
      for (const n of lote) {
        for (const a of pedidos.get(n).articulos) {
          const ya = guardados.get(`${ids.get(n)}|${claveArticulo(a.asin, a.nombre)}`)?.shift()
          if (!ya) { articulos.push([ids.get(n), a]); continue }
          repetidos++
          if (a.enviado && a.enviado !== ya.ship_date) await tx.run('UPDATE tr_amazon_items SET ship_date = ? WHERE id = ?', [a.enviado, ya.id])
        }
      }
    }
    for (let i = 0; i < articulos.length; i += LOTE) {
      const filas = []
      for (const [pedidoId, a] of articulos.slice(i, i + LOTE)) filas.push([pedidoId, a.asin || null, a.nombre, a.cantidad, a.unitario, a.neto, a.impuesto, a.enviado, (await reglaPara(a.nombre))?.categoria_id ?? null])
      await tx.run(`INSERT INTO tr_amazon_items (amazon_order_id, asin, product_name, quantity, unit_price, item_total, item_tax, ship_date, categoria_id) VALUES ${filas.map(() => '(?,?,?,?,?,?,?,?,?)').join(',')}`, filas.flat())
    }
  })
  return { pedidos: nuevos, articulos: articulos.length, repetidos, omitidos }
}

module.exports = { VISTAS: Object.keys(VISTAS), listar, uno, cargosSinPedido, sugerencias, candidatos, fijarCargos, soltarCargos, contarCargos, categorizar, importar, leerCsv, proponer }
