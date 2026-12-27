'use strict'
/**
 * Errores y validación de entrada, iguales para todas las rutas.
 *
 * Express 5 manda al manejador global cualquier rechazo de un handler async, así
 * que las rutas no necesitan try/catch: lanzan `new HttpError(...)` cuando el
 * mensaje es para el usuario, y cualquier otra excepción sale como 500 genérico
 * (el detalle queda en el log, nunca en la respuesta).
 */
const { esISO, esMes } = require('./fechas')

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; this.expuesto = true }
}

const vacio = v => v === undefined || v === null || v === ''

/** Lee y valida campos de `req.body` / `req.query`. Lanza 400 con el nombre del campo. */
const campo = {
  entero(v, nombre, { min = 1, max = Number.MAX_SAFE_INTEGER, opcional = false } = {}) {
    if (vacio(v)) { if (opcional) return null; throw new HttpError(400, `Falta ${nombre}`) }
    const n = Number(v)
    if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `Revisa ${nombre}: el valor no es válido`)
    return n
  },
  numero(v, nombre, { min = -Infinity, max = Infinity, opcional = false } = {}) {
    if (vacio(v)) { if (opcional) return null; throw new HttpError(400, `Falta ${nombre}`) }
    const n = Number(v)
    if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `Revisa ${nombre}: el valor no es válido`)
    return n
  },
  texto(v, nombre, { max = 255, opcional = false } = {}) {
    if (vacio(v) || (typeof v === 'string' && !v.trim())) { if (opcional) return null; throw new HttpError(400, `Falta ${nombre}`) }
    if (typeof v !== 'string') throw new HttpError(400, `Revisa ${nombre}: el valor no es válido`)
    if (v.trim().length > max) throw new HttpError(400, `Revisa ${nombre}: admite hasta ${max} caracteres`)
    return v.trim()
  },
  fecha(v, nombre, { opcional = false } = {}) {
    if (vacio(v)) { if (opcional) return null; throw new HttpError(400, `Falta ${nombre}`) }
    if (!esISO(v)) throw new HttpError(400, `Revisa ${nombre}: el formato es AAAA-MM-DD`)
    return v
  },
  mes(v, nombre, { opcional = false } = {}) {
    if (vacio(v)) { if (opcional) return null; throw new HttpError(400, `Falta ${nombre}`) }
    if (!esMes(v)) throw new HttpError(400, `Revisa ${nombre}: el formato es AAAA-MM`)
    return v
  },
  opcion(v, nombre, opciones, { opcional = false } = {}) {
    if (vacio(v)) { if (opcional) return null; throw new HttpError(400, `Falta ${nombre}`) }
    if (!opciones.includes(v)) throw new HttpError(400, `Revisa ${nombre}: las opciones son ${opciones.join(', ')}`)
    return v
  },
  booleano: v => v === true || v === 1 || v === '1' || v === 'true',
  /** Lista de enteros: acepta un arreglo o "1,2,3". */
  ids(v, nombre, { max = 1000 } = {}) {
    const lista = Array.isArray(v) ? v : vacio(v) ? [] : String(v).split(',')
    if (lista.length > max) throw new HttpError(400, `Revisa ${nombre}: admite hasta ${max} elementos`)
    return lista.map(x => campo.entero(x, nombre))
  },
}

function noEncontrado(_req, res) {
  res.status(404).json({ error: 'No existe esa ruta' })
}

// Express reconoce al manejador por sus 4 argumentos
function manejarError(err, req, res, _next) {
  if (res.headersSent) return res.destroy()
  if (err.expuesto) return res.status(err.status || 400).json({ error: err.message })
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'El contenido enviado es demasiado grande' })
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'El JSON enviado no es válido' })
  if (err.name === 'MulterError') {
    return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'El archivo es demasiado grande' : 'No se pudo leer el archivo' })
  }
  if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ya existe un registro igual' })
  console.error(`[${req.method} ${req.path}]`, err)
  res.status(500).json({ error: 'Error interno del servidor' })
}

module.exports = { HttpError, campo, noEncontrado, manejarError }
