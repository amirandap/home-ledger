'use strict'
/** Aviso de consumo que llega por correo, ya leído por el parser → tabla `avisos`. */
const db = require('../../db')
const { HttpError } = require('../http')
const { resolverCuenta } = require('../cuentas')
const { reglaPara } = require('../reglas')
const { prepararFila, comercioDe, numerar, clave, base } = require('./preparar')
const { GUARDADO, conCorreo, fechaUtc } = require('./correos')

const AUTORIZACION = /\bautorizaci[oó]n\b|\bautoriz[oó]\b|pre-?autoriz|\bhold\b/i
/** Dos correos con el mismo cargo y esta diferencia de hora son el mismo aviso entregado dos veces. */
const MISMO_AVISO_SEG = 60

async function preparar(t) {
  const fila = prepararFila(t)
  if (!fila) throw new HttpError(400, 'transaction no trae una fecha y un monto válidos')
  const comercio = comercioDe(fila.concepto)
  const [cta, regla, categoria] = await Promise.all([
    resolverCuenta({ banco: t.banco, tarjetaCuenta: t.tarjeta_cuenta, cuenta: t.cuenta }),
    reglaPara(comercio === fila.concepto ? comercio : `${comercio} ${fila.concepto}`),
    t.categoria_id ? db.get('SELECT id FROM tr_categorias WHERE id = ?', [t.categoria_id]) : null,
  ])
  return { ...fila, cta, categoria_id: regla?.categoria_id ?? categoria?.id ?? null, kind: t.kind || (AUTORIZACION.test(fila.concepto) ? 'autorizacion' : 'consumo') }
}

async function guardar(tx, a, { correoId, recibido, plantilla }) {
  const iguales = await tx.query(`
    SELECT a.id, a.concepto, a.email_message_id, ABS(TIMESTAMPDIFF(SECOND, e.received_at, ?)) AS seg
      FROM tr_avisos a LEFT JOIN tr_email_messages e ON e.id = a.email_message_id
     WHERE a.fecha = ? AND a.monto = ? AND COALESCE(a.tarjeta_cuenta,'') = ? AND COALESCE(a.banco,'') = ?`,
  [recibido, a.fecha, a.monto, a.tarjeta_cuenta || '', a.banco || ''])
  // Sin hora para comparar se asume que es el mismo.
  const mismo = iguales.find(i => base(i.concepto) === base(a.concepto) && (i.email_message_id === correoId || i.seg === null || i.seg <= MISMO_AVISO_SEG))
  if (mismo) return { id: mismo.id, inserted: false }
  const { insertId } = await tx.run(`
    INSERT INTO tr_avisos (fecha, fecha_us, concepto, concepto_norm, monto, moneda, banco, tarjeta_cuenta, terminal, cuenta_id, destino, tipo, categoria_id, origen, template_id, email_message_id, kind, estado)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'email', ?, ?, ?, 'pendiente')`,
  [a.fecha, a.fecha_us, numerar(a.concepto, new Set(iguales.map(i => clave(i.concepto)))), a.concepto_norm, a.monto, a.moneda, a.banco, a.tarjeta_cuenta,
    a.cta.terminal, a.cta.cuentaId, a.destino, a.tipo, a.categoria_id, plantilla, correoId, a.kind])
  return { id: insertId, inserted: true }
}

/** Contrato con n8n: ver README.md. */
async function ingerirAviso({ email, matched, reason = null, template, transaction, source = 'n8n' } = {}) {
  const messageId = email?.messageId || email?.message_id
  if (!messageId) throw new HttpError(400, 'email.messageId es obligatorio — es la clave de idempotencia')
  const reconocido = !!(matched && transaction)
  const plantilla = template?.id || null
  // Uno que no se reconoció vuelve a intentarse si ahora el parser sí lo entiende.
  const hecho = f => GUARDADO.includes(f.status) || (f.status === 'skipped' && !reconocido)

  const r = await conCorreo({ email, messageId, source, kind: 'transaction' }, hecho, {
    preparar: () => (reconocido ? preparar(transaction) : null),
    guardar: async (tx, correoId, listo) => {
      if (!listo) return { seguimiento: { status: 'skipped', template_id: plantilla, error: reason } }
      const aviso = await guardar(tx, listo, { correoId, recibido: fechaUtc(email.date), plantilla })
      return { aviso, kind: listo.kind, seguimiento: { status: 'parsed', template_id: plantilla, kind: listo.kind, aviso_id: aviso.id } }
    },
  })
  if (r.previo) return { ok: true, duplicate: true, trackId: r.previo.id, status: r.previo.status, movimientoId: r.previo.movimiento_id || null, inserted: false }
  if (!r.aviso) return { ok: true, duplicate: false, trackId: r.id, status: 'skipped', reason, movimientoId: null, inserted: false }
  return { ok: true, duplicate: false, trackId: r.id, status: 'parsed', avisoId: r.aviso.id, kind: r.kind, inserted: r.aviso.inserted }
}

module.exports = { ingerirAviso }
