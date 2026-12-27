'use strict'
/**
 * Reemplaza `db.js` por tablas en memoria: en CI no hay MySQL. Entiende las
 * consultas de lib/ingesta, respeta los índices únicos y deshace las
 * transacciones que fallan. Lo que no reconoce devuelve vacío.
 * Cargar ANTES que el código que se prueba.
 */
const fs = require('node:fs')
const carpeta = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'archivos-'))
process.env.ARCHIVOS_DIR = carpeta // que las pruebas no toquen los documentos de verdad
for (const k of ['R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']) delete process.env[k]
process.on('exit', () => fs.rmSync(carpeta, { recursive: true, force: true }))

const UNICOS = {
  movimientos: ['fecha', 'concepto', 'monto', 'tarjeta_cuenta', 'banco'], avisos: ['fecha', 'concepto', 'monto', 'tarjeta_cuenta', 'banco'],
  files: ['file_name'], email_messages: ['message_id'], bill_instances: ['bill_template_id', 'period_label'],
}
const CUENTAS = [
  { terminal: 'AMEX-1001', vigente: 0, desde: null, hasta: '2026-05', cuenta_id: 4, cuenta_nombre: 'Amex', numero_cuenta: '40000004', banco_nombre: 'Scotiabank', cuenta_tipo: 'tarjeta' },
  { terminal: 'AMEX-1002', vigente: 1, desde: '2026-06', hasta: null, cuenta_id: 4, cuenta_nombre: 'Amex', numero_cuenta: '40000004', banco_nombre: 'Scotiabank', cuenta_tipo: 'tarjeta' },
  { terminal: 'Scotiabank', vigente: 1, desde: null, hasta: null, cuenta_id: 1, cuenta_nombre: 'Ahorro', numero_cuenta: '10000001', banco_nombre: 'Scotiabank', cuenta_tipo: 'banco' },
  { terminal: 'VISA-2001', vigente: 1, desde: null, hasta: null, cuenta_id: 5, cuenta_nombre: 'Visa', numero_cuenta: '50000005', banco_nombre: 'Scotiabank', cuenta_tipo: 'tarjeta' },
]

let tablas
let fallo = null
const limpiar = () => {
  tablas = { movimientos: [], avisos: [], files: [], email_messages: [], file_links: [], bill_instances: [], bill_templates: [], cat_rules: [], categorias: [] }
  fallo = null
}
limpiar()

const contar = texto => (texto.match(/\?/g) || []).length
const literal = v => (v === 'NULL' ? null : /^'/.test(v) ? v.slice(1, -1) : new Date().toISOString())

function insertar(sql, args) {
  const [, tabla, cols, resto] = /INTO tr_(\w+) \(([^)]+)\)\s*VALUES([\s\S]*)/.exec(sql)
  const columnas = cols.split(',').map(c => c.trim())
  const valores = resto.split('ON DUPLICATE')[0].match(/\?|'[^']*'|UTC_TIMESTAMP\(\)|NULL/g)
  const resta = [...args]
  let insertId = null
  for (let i = 0; i < valores.length; i += columnas.length) {
    const fila = Object.fromEntries(columnas.map((c, j) => [c, valores[i + j] === '?' ? resta.shift() ?? null : literal(valores[i + j])]))
    const clave = UNICOS[tabla]
    const igual = clave && clave.every(c => fila[c] !== null) && tablas[tabla].find(f => clave.every(c => f[c] === fila[c]))
    if (igual) {
      if (!sql.includes('ON DUPLICATE')) throw Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' })
      if (sql.includes('status = IF(')) Object.assign(igual, { status: 'error', error: fila.error })
      return { affectedRows: 1, insertId: igual.id }
    }
    fila.id = tablas[tabla].length + 1
    tablas[tabla].push(fila)
    insertId ??= fila.id
  }
  return { affectedRows: valores.length / columnas.length, insertId }
}

function actualizar(sql, args) {
  const m = /^\s*UPDATE tr_(\w+) SET ([\s\S]+) WHERE id (?:= \?|IN \([^)]*\))\s*$/.exec(sql)
  if (!m) return { affectedRows: 0 }
  const partes = m[2].split(/,\s*(?=\w+ = )/).map(p => p.split(' = '))
  const n = partes.filter(([, v]) => v.trim() === '?').length
  const ids = args.slice(n)
  const filas = tablas[m[1]].filter(f => ids.includes(f.id))
  for (const f of filas) { let i = 0; for (const [c, v] of partes) f[c.trim()] = v.trim() === '?' ? args[i++] ?? null : new Date().toISOString() }
  return { affectedRows: filas.length }
}

function consultar(sql, args) {
  if (/FROM tr_banco_cuenta/.test(sql)) return CUENTAS
  if (/FROM tr_cat_rules/.test(sql)) return tablas.cat_rules
  if (/FROM tr_bill_templates WHERE is_active/.test(sql)) return tablas.bill_templates
  if (/FROM tr_bill_instances WHERE bill_template_id = \? AND period_label/.test(sql)) return tablas.bill_instances.filter(b => b.bill_template_id === args[0] && b.period_label === args[1])
  if (/FROM tr_movimientos WHERE fecha IN/.test(sql)) {
    const n = contar(/fecha IN \(([^)]*)\)/.exec(sql)[1])
    return tablas.movimientos.filter(m => args.slice(0, n).includes(m.fecha) && args.slice(n).includes(m.banco))
  }
  if (/FROM tr_files WHERE file_type = 'estado'/.test(sql)) return tablas.files.filter(f => f.file_type === 'estado' && (f.file_name === args[0] || args.slice(1).includes(f.banco)))
  if (/FROM tr_avisos a LEFT JOIN tr_email_messages/.test(sql)) {
    const [recibido, fecha, monto, tarjeta, banco] = args
    return tablas.avisos.filter(a => a.fecha === fecha && a.monto === monto && (a.tarjeta_cuenta || '') === tarjeta && (a.banco || '') === banco).map(a => {
      const e = tablas.email_messages.find(x => x.id === a.email_message_id)
      return { ...a, seg: recibido && e?.received_at ? Math.abs(Date.parse(`${recibido}Z`) - Date.parse(`${e.received_at}Z`)) / 1000 : null }
    })
  }
  const simple = /^\s*SELECT [^;]*? FROM tr_(\w+) WHERE (\w+) = \?\s*$/.exec(sql)
  return simple && tablas[simple[1]] ? tablas[simple[1]].filter(f => f[simple[2]] === args[0]) : []
}

async function query(sql, args = []) {
  if (args.includes(undefined)) throw new Error('Bind parameters must not contain undefined')
  if (fallo?.test(sql)) throw new Error('la base no responde')
  if (/^\s*INSERT/.test(sql)) return insertar(sql, args)
  if (/^\s*UPDATE/.test(sql)) return actualizar(sql, args)
  return structuredClone(consultar(sql, args))
}
const db = { query, run: query, get: async (sql, args) => (await query(sql, args))[0] }
db.transaction = async fn => {
  const antes = structuredClone(tablas)
  try { return await fn(db) } catch (e) { tablas = antes; throw e }
}
require.cache[require.resolve('../../db')] = { id: 'db', loaded: true, exports: db }

const fetchReal = globalThis.fetch // las pruebas reemplazan el global
/** Sirve un router en un puerto libre. → { pedir(ruta, init), cerrar() } */
async function servir(montar) {
  const app = require('express')()
  montar(app)
  app.use(require('../../lib/http').manejarError)
  const servidor = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)) })
  return {
    pedir: async (ruta, init) => {
      const res = await fetchReal(`http://127.0.0.1:${servidor.address().port}${ruta}`, init)
      const texto = await res.text()
      return { status: res.status, headers: res.headers, texto, cuerpo: /json/.test(res.headers.get('content-type')) ? JSON.parse(texto) : null }
    },
    cerrar: () => new Promise(r => { servidor.closeAllConnections(); servidor.close(r) }),
  }
}

module.exports = { limpiar, tabla: n => tablas[n], fallarEn: re => { fallo = re }, servir }
