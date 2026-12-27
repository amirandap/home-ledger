'use strict'
/**
 * Comprobantes en PDF (recibo de Apple, transferencia de Banreservas, Pago al
 * Instante de Scotiabank): se guardan en evidencia/ y se unen al movimiento
 * que respaldan. El concepto del movimiento no se toca: es parte de su clave y
 * cambiarlo lo duplicaría al reimportar el estado.
 */
const crypto = require('crypto')
const db = require('../../db')
const config = require('../config')
const fs = require('fs')
const { esISO, isoDeDmy, sumarDias, mesDe, sqlISO } = require('../fechas')
const archivos = require('../archivos')

/** Apple cobra hasta unos días después de emitir el recibo. */
const DIAS_RECIBO = 5

/** Campos comunes de cada tipo de recibo que reconoce el parser. */
const LECTORES = {
  'pdf-receipt': p => ({ tipo: `recibo_${p.type || 'otro'}`, fecha: p.dateIso, monto: p.totalUsd, moneda: 'USD', dias: DIAS_RECIBO, textos: config.valor('comercios.apple'), notas: p.items?.map(i => i.name).join(', ') }),
  'pdf-banreservas-recibo': p => ({ tipo: 'recibo_banreservas', fecha: p.fecha, monto: p.monto, moneda: p.moneda, banco: 'Banreservas', notas: [p.tipo, p.destinatario, p.numeroRef && `Ref. ${p.numeroRef}`].filter(Boolean).join(' · ') }),
  'pdf-scotiabank-pago': p => ({ tipo: 'pago_instante_scotiabank', fecha: p.fechaIso || p.fecha, monto: p.monto, moneda: p.moneda, notas: ['Pago al Instante', p.subtipo === 'recibido' ? p.bancoOrigen : p.bancoDestino, p.referencia && `Ref. ${p.referencia}`].filter(Boolean).join(' · ') }),
}

/** El cargo que respalda: mismo monto, misma fecha (o unos días después) y todavía sin comprobante. */
function buscarMovimiento({ iso, monto, moneda, dias = 0, textos = [], banco }) {
  return db.get(`
    SELECT m.id, m.concepto, m.fecha, m.monto, m.moneda FROM tr_movimientos m
     WHERE ${sqlISO('m.fecha')} BETWEEN ? AND ? AND ABS(ABS(m.monto) - ?) < 0.01 AND COALESCE(m.moneda,'DOP') = ?
       ${banco ? 'AND m.banco LIKE ?' : ''} ${textos.length ? `AND (${textos.map(() => 'UPPER(m.concepto) LIKE ?').join(' OR ')})` : ''}
       AND NOT EXISTS (SELECT 1 FROM tr_file_links l WHERE l.movimiento_id = m.id)
     ORDER BY ABS(DATEDIFF(${sqlISO('m.fecha')}, ?)), m.id LIMIT 1`,
  [sumarDias(iso, -dias), sumarDias(iso, dias), Math.abs(monto), moneda, ...(banco ? [`%${banco}%`] : []), ...textos.map(t => `%${t.toUpperCase()}%`), iso])
}

/** Guarda el comprobante, o null si el parser no reconoció ninguno. `original`: ruta en disco. */
async function guardarComprobante({ data, nombre, original }) {
  const leer = LECTORES[data.file_type]
  if (!leer || !data.parsed) return null
  const r = leer(data.parsed)
  const iso = esISO(r.fecha) ? r.fecha : isoDeDmy(r.fecha)
  const monto = Number(r.monto) || null
  // El contenido decide el nombre: subir el mismo recibo otra vez no lo duplica.
  const huella = crypto.createHash('sha256').update(JSON.stringify([r.tipo, iso, monto, r.notas])).digest('hex').slice(0, 8)
  const archivo = `${r.tipo.replace(/_/g, '-')}_${iso || 'sin-fecha'}_${huella}.pdf`
  const ruta = `evidencia/${archivo}`
  const datos = await fs.promises.readFile(original)
  await archivos.guardar(ruta, datos)
  const previo = await db.get('SELECT f.id, l.movimiento_id FROM tr_files f LEFT JOIN tr_file_links l ON l.file_id = f.id WHERE f.file_name = ?', [archivo])
  const id = previo?.id ?? (await db.run(`
    INSERT INTO tr_files (file_name, original_file_name, file_type, document_type, mime_type, ruta, file_size_bytes, bill_date, detected_amount, detected_period_label, notas, fecha_importacion)
    VALUES (?, ?, 'evidencia', ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
  [archivo, nombre, r.tipo, archivos.TIPOS_ARCHIVO.pdf, ruta, datos.length, iso, monto, iso && mesDe(iso), r.notas || null])).insertId

  let movimiento = previo?.movimiento_id ? await db.get('SELECT id, concepto, fecha, monto, moneda FROM tr_movimientos WHERE id = ?', [previo.movimiento_id]) : null
  if (!movimiento && iso && monto) {
    movimiento = await buscarMovimiento({ ...r, iso, monto, moneda: r.moneda || 'DOP' })
    if (movimiento) await db.run("INSERT IGNORE INTO tr_file_links (file_id, movimiento_id, tipo) VALUES (?, ?, 'comprobante')", [id, movimiento.id])
  }
  return {
    clase: 'comprobante', id, notas: r.notas || null, fecha: iso, monto, moneda: r.moneda || 'DOP', ya_estaba: !!previo,
    movimiento: movimiento ? { ...movimiento, moneda: movimiento.moneda || 'DOP', fecha: isoDeDmy(movimiento.fecha) } : null,
  }
}

module.exports = { guardarComprobante }
