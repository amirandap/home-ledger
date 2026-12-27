'use strict'
/**
 * Documentos de una factura: la factura misma (file_type 'invoice') y los
 * comprobantes de que se pagó ('evidencia').
 *
 * `files` también guarda los estados de cuenta ('estado'). Acá solo se leen: de
 * ellos cuelgan los saldos, así que nada de este archivo los edita ni los borra.
 */
const crypto = require('crypto')
const path = require('path')
const db = require('../db')
const facturas = require('./facturas')
const { HttpError } = require('./http')
const { r2 } = require('./dinero')
const { createClient } = require('./file-parsing-client')
const archivos = require('./archivos')
const { esISO, isoDeDmy, mesDe } = require('./fechas')

const CARPETA = 'bill-docs'
const ESPERA_LECTURA_MS = 45_000
const PROPIOS = "('invoice','evidencia')"
const TIPO = { factura: 'invoice', comprobante: 'evidencia' }

/** El tipo se decide por el contenido: el nombre y el mime los pone quien sube. */
const FIRMAS = [
  ['application/pdf', 'pdf', b => b.subarray(0, 1024).includes('%PDF-')],
  ['image/jpeg', 'jpg', b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/png', 'png', b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ['image/webp', 'webp', b => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'],
]

const fechaISO = v => (esISO(v) ? v : isoDeDmy(v))

function vestir(f) {
  return {
    id: f.id, nombre: f.original_file_name || f.file_name,
    disponible: !!f.ruta, // los estados que llegan por correo no traen el original
    tipo: f.file_type === 'estado' ? 'estado' : f.file_type === 'invoice' ? 'factura' : 'comprobante',
    imagen: /^image\//.test(f.mime_type || '') || /\.(jpe?g|png|webp)$/i.test(f.file_name),
    periodo_id: f.bill_instance_id, plantilla_id: f.bill_template_id, periodo: f.detected_period_label || null, proveedor: f.provider_name_detected || null,
    monto: f.file_type === 'estado' ? null : f.detected_amount || null, vence: f.file_type === 'estado' ? null : fechaISO(f.due_date),
    notas: f.file_type === 'estado' ? null : f.notas || null, subido: String(f.fecha_importacion || '').slice(0, 10) || null,
  }
}

/** Documentos de cada período: los suyos y los ligados a los movimientos que lo pagaron. Map id → lista. */
async function documentosDe(periodos) {
  const out = new Map()
  const ids = periodos.map(p => p.id).filter(Boolean)
  if (!ids.length) return out
  const poner = (id, f, via) => {
    if (!out.has(id)) out.set(id, [])
    if (!out.get(id).some(x => x.id === f.id)) out.get(id).push({ ...vestir(f), via })
  }
  for (const f of await db.query(`SELECT * FROM tr_files WHERE bill_instance_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`, ids)) poner(f.bill_instance_id, f, 'periodo')
  const paga = new Map()
  for (const p of periodos) for (const x of p.pagos) paga.set(x.movimiento_id, [...(paga.get(x.movimiento_id) || []), p.id])
  if (paga.size) {
    const movs = [...paga.keys()]
    const filas = await db.query(`SELECT f.*, l.movimiento_id AS por_movimiento FROM tr_file_links l JOIN tr_files f ON f.id = l.file_id
      WHERE f.file_type IN ${PROPIOS} AND l.movimiento_id IN (${movs.map(() => '?').join(',')}) ORDER BY f.id`, movs)
    for (const f of filas) for (const id of paga.get(f.por_movimiento)) poner(id, f, 'movimiento')
  }
  return out
}

/** Lo adjunto a un movimiento, aunque no pague ninguna factura registrada. */
async function deMovimiento(id) {
  const filas = await db.query(`SELECT f.* FROM tr_file_links l JOIN tr_files f ON f.id = l.file_id WHERE l.movimiento_id = ? AND f.file_type IN ${PROPIOS} ORDER BY f.id`, [id])
  return filas.map(vestir)
}

/** Facturas y comprobantes que no están en ningún período ni movimiento. */
async function sueltos() {
  return (await db.query(`SELECT * FROM tr_files WHERE file_type IN ${PROPIOS} AND bill_instance_id IS NULL AND NOT EXISTS (SELECT 1 FROM tr_file_links l WHERE l.file_id = tr_files.id AND l.movimiento_id IS NOT NULL) ORDER BY id DESC LIMIT 100`)).map(vestir)
}

async function propio(id) {
  const f = await db.get(`SELECT * FROM tr_files WHERE id = ? AND file_type IN ${PROPIOS}`, [id])
  if (!f) throw new HttpError(404, 'Ese documento no existe')
  return f
}

/** Lee proveedor, monto y vencimiento de una factura en PDF. Si no se puede, el documento se guarda igual. */
async function leerFactura(buffer, nombre) {
  try {
    const { data } = await createClient({ timeoutMs: ESPERA_LECTURA_MS }).parse({ buffer, fileName: nombre, module: 'invoice', password: process.env.PDF_PWD })
    const monto = Number(data.monto_factura ?? data.total ?? data.amount ?? data.totalAmount)
    const proveedor = data.provider || data.vendor || data.vendorName || data.issuer?.name
    return {
      proveedor: typeof proveedor === 'string' ? proveedor.trim().slice(0, 255) : null,
      monto: monto > 0 ? r2(monto) : null,
      vence: fechaISO(data.fecha_vencimiento || data.dueDate || data.due_date),
    }
  } catch (e) {
    console.warn('[documentos] no pude leer la factura:', e.message)
    return null
  }
}

/** Período al que pertenece una factura según su proveedor y el mes en que vence. */
async function adivinarPeriodo({ proveedor, vence }) {
  if (!proveedor || !vence) return null
  const fila = await db.get(`
    SELECT bi.id FROM tr_bill_instances bi JOIN tr_bill_templates bt ON bt.id = bi.bill_template_id
     WHERE bt.is_active = 1 AND bi.status <> 'cancelled' AND (LOWER(bt.name) = LOWER(?) OR LOWER(bt.vendor_name) = LOWER(?)) AND (bi.period_label = ? OR bi.due_date LIKE ?)
     ORDER BY bi.period_label = ? DESC LIMIT 1`, [proveedor, proveedor, mesDe(vence), `${mesDe(vence)}%`, mesDe(vence)])
  return fila?.id ?? null
}

/** Lo que dice la factura reemplaza una estimación. Si el monto ya estaba confirmado no se toca: la pantalla ofrece usarlo. */
async function aplicar(periodoId, { monto, vence }) {
  const p = await facturas.periodo(periodoId)
  if (!monto || !(p.sin_monto || p.monto_estimado) || ['pagada', 'cancelada'].includes(p.estado)) return false
  await facturas.editarPeriodo(periodoId, { [p.moneda === 'USD' ? 'usd' : 'dop']: monto, ...(vence && { vence }) })
  return true
}

/**
 * Guarda un archivo. Con `periodoId` queda en ese período; sin él se busca por
 * proveedor y mes. `reemplaza` hereda la nota y el período del anterior y lo borra.
 */
async function guardar({ buffer, nombre, tipo, periodoId = null, movimientoId = null, notas = null, reemplaza = null }) {
  const firma = FIRMAS.find(([, , es]) => es(buffer))
  if (!firma) throw new HttpError(400, 'Sube un PDF o una imagen (JPG, PNG o WebP)')
  const [mime, ext] = firma
  const previo = reemplaza ? await propio(reemplaza) : null
  periodoId ??= previo?.bill_instance_id ?? null
  notas ??= previo?.notas ?? null
  const leido = tipo === 'factura' && ext === 'pdf' ? await leerFactura(buffer, nombre) : null
  if (!periodoId && leido) periodoId = await adivinarPeriodo(leido)
  const per = periodoId ? await db.get('SELECT id, bill_template_id, period_label FROM tr_bill_instances WHERE id = ?', [periodoId]) : null
  if (periodoId && !per) throw new HttpError(404, 'Esa factura no existe')
  if (movimientoId && !(await db.get('SELECT id FROM tr_movimientos WHERE id = ?', [movimientoId]))) throw new HttpError(404, 'Ese movimiento no existe')

  const base = path.parse(nombre).name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 60) || 'documento'
  const archivo = `${base}-${crypto.randomBytes(6).toString('hex')}.${ext}`
  const ruta = `${CARPETA}/${archivo}`
  await archivos.guardar(ruta, buffer)
  let id
  try {
    ({ insertId: id } = await db.run(`
      INSERT INTO tr_files (file_name, original_file_name, file_type, document_type, mime_type, ruta, file_size_bytes, bill_template_id, bill_instance_id,
                         detected_period_label, detected_amount, due_date, provider_name_detected, notas)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [archivo, nombre.slice(0, 255), TIPO[tipo], tipo, mime, ruta, buffer.length, per?.bill_template_id ?? null, periodoId,
      per?.period_label ?? (leido?.vence ? mesDe(leido.vence) : null), leido?.monto ?? null, leido?.vence ?? null, leido?.proveedor ?? null, notas]))
  } catch (e) {
    await archivos.borrar(ruta).catch(() => {}) // que se vea el error de la base, no el de la limpieza
    throw e
  }
  if (movimientoId) await db.run('INSERT INTO tr_file_links (file_id, movimiento_id, tipo) VALUES (?, ?, ?)', [id, movimientoId, tipo])
  if (previo) {
    await db.run('INSERT IGNORE INTO tr_file_links (file_id, movimiento_id, tipo) SELECT ?, movimiento_id, tipo FROM tr_file_links WHERE file_id = ?', [id, previo.id])
    await quitar(previo.id)
  }
  return { ...vestir(await propio(id)), aplicada: periodoId && leido ? await aplicar(periodoId, leido) : false }
}

/** `cambios`: { notas, periodo_id, tipo }. Lo que no viene no se toca. */
async function editar(id, cambios) {
  await propio(id)
  const set = {}
  if ('notas' in cambios) set.notas = cambios.notas
  if ('tipo' in cambios) set.file_type = TIPO[cambios.tipo]
  if ('periodo_id' in cambios) {
    const per = cambios.periodo_id && await db.get('SELECT bill_template_id, period_label FROM tr_bill_instances WHERE id = ?', [cambios.periodo_id])
    if (cambios.periodo_id && !per) throw new HttpError(404, 'Esa factura no existe')
    Object.assign(set, { bill_instance_id: cambios.periodo_id }, per && { bill_template_id: per.bill_template_id, detected_period_label: per.period_label })
  }
  if (!Object.keys(set).length) throw new HttpError(400, 'No hay nada que cambiar')
  await db.run(`UPDATE tr_files SET ${Object.keys(set).map(k => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(set), id])
  return vestir(await propio(id))
}

async function quitar(id) {
  const f = await propio(id)
  await db.run(`DELETE FROM tr_files WHERE id = ? AND file_type IN ${PROPIOS}`, [id])
  if (f.ruta && !(await db.get('SELECT id FROM tr_files WHERE ruta = ?', [f.ruta]))) await archivos.borrar(f.ruta)
}

module.exports = { documentosDe, deMovimiento, sueltos, guardar, editar, quitar, TIPOS: Object.keys(TIPO) }
