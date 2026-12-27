'use strict'
/** Estado de cuenta que llega por correo, ya leído por el parser. n8n no manda el archivo original: `files.ruta` queda en null. */
const { HttpError } = require('../http')
const { fuenteDe } = require('./preparar')
const { leerEstado, guardarEstado, cerrar } = require('./persistir')
const { GUARDADO, conCorreo, enTransaccion } = require('./correos')

/** Contrato con n8n: ver README.md. */
async function ingerirEstado({ file, email, pipeline, source = 'n8n' } = {}) {
  const nombre = file?.name || file?.filename
  if (!nombre) throw new HttpError(400, 'file.name es obligatorio')
  const fuente = fuenteDe(nombre, file.ext)
  if (!fuente) throw new HttpError(400, `extension no soportada en "${nombre}" (pdf, csv, xls, xlsx)`)
  const filas = pipeline?.rows
  if (!Array.isArray(filas) || !filas.length) throw new HttpError(400, 'pipeline.rows vacio — no hay nada que importar')

  const cuenta = pipeline.cuenta || file.cuenta || null
  const limpio = String(nombre).replace(/[^\w.-]/g, '_')
  const pasos = {
    preparar: () => leerEstado({ nombre: limpio, ext: file.ext?.toLowerCase(), banco: pipeline.banco || file.banco, cuenta, fechaCorte: pipeline.fecha_corte, facturacion: pipeline.billing, filas }),
    guardar: async (tx, _correoId, leido) => {
      const estado = await guardarEstado(tx, leido)
      const error = estado.ignoradas ? `Líneas sin fecha o monto válidos que no se importaron: ${estado.ignoradas}` : null
      return { estado, seguimiento: { status: 'statement-imported', kind: 'statement', estado_id: estado.archivoId, error } }
    },
  }

  // Un correo puede traer varios adjuntos y n8n manda cada uno aparte con el mismo Message-ID.
  // `uid` no se guarda por lo mismo: es único por correo. Sin Message-ID no hay seguimiento.
  const messageId = email?.messageId || email?.message_id
  const r = messageId
    ? await conCorreo({ email, messageId: `${messageId}#${limpio}`, source, kind: 'statement' }, f => GUARDADO.includes(f.status) || f.status === 'skipped', pasos)
    : await pasos.preparar().then(leido => enTransaccion(tx => pasos.guardar(tx, null, leido)))
  if (r.previo) return { ok: true, duplicate: true, trackId: r.previo.id, status: r.previo.status, estadoId: r.previo.estado_id || null, inserted: 0 }

  const e = r.estado
  await cerrar(e)
  return {
    ok: true, duplicate: false, trackId: r.id ?? null, status: 'statement-imported', estadoId: e.archivoId,
    inserted: fuente === 'pdf' ? e.nuevas : { inserted: e.nuevas, skipped: e.repetidas, watermarkSkipped: 0 },
    banco: e.terminal, terminalResuelto: !!e.cta.terminal, viaResolucion: e.cta.via,
    cuenta, cuentaId: e.cta.cuentaId, cuentaNombre: e.cta.cuentaNombre, mesEstado: e.fechaCorte && e.mes, rows: filas.length, billInstance: e.factura,
  }
}

module.exports = { ingerirEstado }
