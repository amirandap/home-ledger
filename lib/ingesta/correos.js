'use strict'
/**
 * Registro de los correos que manda n8n (`email_messages`): evita procesar dos
 * veces el mismo y deja ver si siguen entrando.
 */
const crypto = require('crypto')
const db = require('../../db')
const config = require('../config')
const { HttpError, campo } = require('../http')
const { escaparLike } = require('../movimientos')
const { isoDeDmy } = require('../fechas')

const GUARDADO = ['parsed', 'statement-imported', 'duplicate']
const SIN_BUZON = 'desconocida' // `account` no acepta NULL

/** Cualquier fecha de correo → 'AAAA-MM-DD HH:MM:SS' en UTC; una inválida queda en null. */
function fechaUtc(v) {
  const d = v ? new Date(v) : null
  return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 19).replace('T', ' ') : null
}

/** Transacción que se repite si otra entrega simultánea se cruzó: al segundo intento ya ve lo que guardó la primera. */
async function enTransaccion(fn) {
  for (let intento = 1; ; intento++) {
    try { return await db.transaction(fn) } catch (e) {
      if (intento === 5 || !['ER_DUP_ENTRY', 'ER_LOCK_DEADLOCK'].includes(e.code)) throw e
    }
  }
}

const UPSERT = `
  INSERT INTO tr_email_messages (source, account, folder, uid, message_id, from_addr, subject, received_at, raw_hash, kind, status, error, processed_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`

/**
 * Procesa un correo una sola vez. `hecho(fila)` dice si lo que ya había quedó
 * bien guardado; si falló o quedó a medias se procesa de nuevo sobre la misma
 * fila. `preparar` corre antes de la transacción (consulta el pool) y `guardar`
 * adentro: devuelve las columnas de seguimiento que hay que escribir.
 * El `uid` del buzón no se guarda: se repite entre buzones y su índice único
 * confundiría dos correos distintos. La clave es message_id.
 * → { previo } si no había nada que hacer, o { id, listo, ...lo que devolvió guardar }
 */
async function conCorreo({ email, messageId, source, kind }, hecho, { preparar, guardar }) {
  const datos = [
    source, email.account || SIN_BUZON, email.folder || 'gmail', null, messageId, email.from || null, email.subject || null, fechaUtc(email.date),
    crypto.createHash('sha256').update(`${email.subject || ''}|${messageId}`).digest('hex'), kind,
  ].map(v => (typeof v === 'string' ? v.slice(0, 512) : v))
  const previo = await db.get('SELECT * FROM tr_email_messages WHERE message_id = ?', [messageId])
  if (previo && hecho(previo)) return { previo }
  try {
    const listo = await preparar()
    return await enTransaccion(async tx => {
      const { insertId: id } = await tx.run(UPSERT, [...datos, 'pending', null]) // espera a otra entrega simultánea del mismo correo
      const fila = await tx.get('SELECT * FROM tr_email_messages WHERE id = ?', [id])
      if (hecho(fila)) return { previo: fila }
      const { seguimiento, ...resto } = await guardar(tx, id, listo)
      const columnas = { error: null, ...seguimiento }
      await tx.run(`UPDATE tr_email_messages SET ${Object.keys(columnas).map(c => `${c} = ?`).join(', ')}, processed_at = UTC_TIMESTAMP() WHERE id = ?`, [...Object.values(columnas), id])
      return { id, ...resto }
    })
  } catch (e) {
    const motivo = String(e.message).slice(0, 1000)
    await db.run(`${UPSERT}, error = IF(status IN ('pending','error'), VALUES(error), error), processed_at = VALUES(processed_at), status = IF(status = 'pending', 'error', status)`, [...datos, 'error', motivo])
      .catch(e2 => console.error('[ingesta] no pude anotar el error del correo:', e2.message))
    throw e
  }
}

// ── Lectura (Sistema → Correos) ─────────────────────────────────────────────

// 'pending' solo queda en filas viejas: el proceso murió antes de guardar.
const ESTADO = `CASE WHEN e.status IN (${GUARDADO.map(s => `'${s}'`).join(',')}) THEN 'guardado' WHEN e.status = 'skipped' THEN 'sin_reconocer' ELSE 'error' END`
const ESTADOS = ['guardado', 'sin_reconocer', 'error']
const RECIBIDO = 'COALESCE(e.received_at, e.created_at)'

async function resumen() {
  const [filas, ultimo] = await Promise.all([
    db.query(`SELECT ${ESTADO} AS estado, COUNT(*) AS n FROM tr_email_messages e GROUP BY 1`),
    db.get(`SELECT MAX(${RECIBIDO}) AS recibido, TIMESTAMPDIFF(HOUR, MAX(${RECIBIDO}), UTC_TIMESTAMP()) AS horas FROM tr_email_messages e`),
  ])
  const horas = ultimo.recibido ? Math.max(ultimo.horas, 0) : null
  const avisar = config.valor('alertas.correo_horas')
  return {
    ultimo: ultimo.recibido, horas, avisar_horas: avisar, flujo: config.valor('ingesta.flujo_nombre') || null,
    salud: horas === null ? 'vacio' : horas >= config.valor('alertas.correo_horas_critico') ? 'detenido' : horas >= avisar ? 'atrasado' : 'al_dia',
    conteos: Object.fromEntries(ESTADOS.map(e => [e, filas.find(f => f.estado === e)?.n || 0])),
    ingesta_configurada: !!process.env.INGEST_API_KEY,
  }
}

const SELECT = `
  SELECT e.*, ${RECIBIDO} AS recibido, ${ESTADO} AS estado_app, a.concepto, a.monto, a.moneda, a.fecha AS aviso_fecha, a.estado AS aviso_estado, a.movimiento_id AS aviso_movimiento,
         f.file_name, f.mes_estado, f.tx_count, COALESCE(c.nombre, a.terminal, f.banco) AS cuenta
    FROM tr_email_messages e LEFT JOIN tr_avisos a ON a.id = e.aviso_id LEFT JOIN tr_files f ON f.id = e.estado_id
    LEFT JOIN tr_banco_cuenta bc ON bc.banco = f.banco LEFT JOIN tr_cuentas c ON c.id = COALESCE(a.cuenta_id, bc.cuenta_id)`

const vestir = e => ({
  id: e.id, recibido: e.recibido, de: e.from_addr, asunto: e.subject, estado: e.estado_app, clase: e.kind === 'statement' ? 'estado' : 'aviso', cuenta: e.cuenta,
  motivo: e.status === 'pending' ? 'Se quedó a medias: el servidor se detuvo antes de guardarlo' : e.error || null,
  aviso: e.concepto == null ? null : { id: e.aviso_id, concepto: e.concepto, monto: e.monto, moneda: e.moneda || 'DOP', fecha: isoDeDmy(e.aviso_fecha), estado: e.aviso_estado, movimiento_id: e.aviso_movimiento },
  archivo: e.file_name ? { id: e.estado_id, nombre: e.file_name, mes: e.mes_estado, lineas: e.tx_count } : null,
})

async function listar(q) {
  const estado = campo.opcion(q.estado, 'estado', ESTADOS, { opcional: true })
  const texto = campo.texto(q.q, 'q', { max: 120, opcional: true })
  const limit = campo.entero(q.limit, 'limit', { max: 200, opcional: true }) || 50
  const offset = campo.entero(q.offset, 'offset', { min: 0, opcional: true }) || 0
  const like = texto && `%${escaparLike(texto)}%`
  const donde = [estado && `${ESTADO} = ?`, like && '(e.subject LIKE ? OR e.from_addr LIKE ? OR e.error LIKE ?)'].filter(Boolean)
  const args = [...(estado ? [estado] : []), ...(like ? [like, like, like] : [])]
  const where = donde.length ? `WHERE ${donde.join(' AND ')}` : ''
  const [filas, total] = await Promise.all([
    db.query(`${SELECT} ${where} ORDER BY ${RECIBIDO} DESC, e.id DESC LIMIT ${limit} OFFSET ${offset}`, args),
    db.get(`SELECT COUNT(*) AS n FROM tr_email_messages e ${where}`, args),
  ])
  return { rows: filas.map(vestir), total: total.n, limit, offset }
}

async function detalle(id) {
  const e = await db.get(`${SELECT} WHERE e.id = ?`, [id])
  if (!e) throw new HttpError(404, 'Ese correo no existe')
  return { ...vestir(e), buzon: e.account === SIN_BUZON ? null : e.account, plantilla: e.template_id, procesado: e.processed_at, message_id: e.message_id }
}

module.exports = { GUARDADO, conCorreo, enTransaccion, fechaUtc, resumen, listar, detalle }
