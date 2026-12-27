'use strict'
/**
 * Facturas por cobrar en Odoo, por XML-RPC.
 *
 * El cliente está escrito a mano porque el paquete `xmlrpc` no tiene
 * mantenimiento y arrastra dependencias con vulnerabilidades; aquí solo hacen
 * falta authenticate() y execute_kw(). La respuesta se lee con fast-xml-parser.
 */
const { XMLParser } = require('fast-xml-parser')
const fs = require('fs')
const path = require('path')

const config = require('./config')
const { hoy, diasEntre } = require('./fechas')
const { HttpError } = require('./http')
const { DIR } = require('./archivos')

const { ODOO_URL, ODOO_DB, ODOO_USERNAME, ODOO_API_KEY } = process.env
const configurado = () => !!(ODOO_URL && ODOO_DB && ODOO_USERNAME && ODOO_API_KEY)
const ESPERA_MS = 12_000

const CACHE_FILE = path.join(DIR, '.cache', 'odoo-cobros.json')

function escapeXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function marshalValue(v) {
  if (v === null || v === undefined) return '<value><nil/></value>'
  if (typeof v === 'boolean') return `<value><boolean>${v ? 1 : 0}</boolean></value>`
  if (typeof v === 'number') {
    return Number.isInteger(v)
      ? `<value><int>${v}</int></value>`
      : `<value><double>${v}</double></value>`
  }
  if (Array.isArray(v)) {
    return `<value><array><data>${v.map(marshalValue).join('')}</data></array></value>`
  }
  if (typeof v === 'object') {
    const members = Object.entries(v)
      .map(([k, val]) => `<member><name>${escapeXml(k)}</name>${marshalValue(val)}</member>`)
      .join('')
    return `<value><struct>${members}</struct></value>`
  }
  return `<value><string>${escapeXml(v)}</string></value>`
}

function buildRequest(method, params) {
  const paramsXml = params.map(p => `<param>${marshalValue(p)}</param>`).join('')
  return `<?xml version="1.0"?><methodCall><methodName>${method}</methodName><params>${paramsXml}</params></methodCall>`
}

/** Walk a parsed <value> node (from fast-xml-parser) back into a JS value. */
function unmarshalValue(node) {
  if (node === undefined || node === null) return null
  if (typeof node !== 'object') return node // bare text under <value> = string
  if ('nil' in node) return null
  if ('boolean' in node) return String(node.boolean) === '1'
  if ('int' in node) return Number(node.int)
  if ('i4' in node) return Number(node.i4)
  if ('double' in node) return Number(node.double)
  if ('string' in node) return typeof node.string === 'object' ? '' : String(node.string)
  if ('dateTime.iso8601' in node) return String(node['dateTime.iso8601'])
  if ('array' in node) {
    const data = node.array?.data?.value
    if (data === undefined) return []
    return (Array.isArray(data) ? data : [data]).map(unmarshalValue)
  }
  if ('struct' in node) {
    const members = node.struct?.member
    if (members === undefined) return {}
    const list = Array.isArray(members) ? members : [members]
    const obj = {}
    for (const m of list) obj[m.name] = unmarshalValue(m.value)
    return obj
  }
  return null
}

async function xmlrpcCall(endpoint, method, params) {
  const body = buildRequest(method, params)
  const res = await fetch(`${ODOO_URL}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml' },
    body,
    signal: AbortSignal.timeout(ESPERA_MS),
  })
  if (!res.ok) throw new Error(`Odoo HTTP ${res.status}`)
  const xml = await res.text()
  const parser = new XMLParser({ ignoreAttributes: true })
  const parsed = parser.parse(xml)
  const mr = parsed.methodResponse
  if (mr.fault) {
    const fault = unmarshalValue(mr.fault.value)
    throw new Error(`Odoo fault: ${fault.faultString || JSON.stringify(fault)}`)
  }
  const value = mr.params?.param?.value
  return unmarshalValue(value)
}

async function autenticar() {
  const uid = await xmlrpcCall('/xmlrpc/2/common', 'authenticate', [ODOO_DB, ODOO_USERNAME, ODOO_API_KEY, {}])
  if (!uid || typeof uid !== 'number') throw new Error('Odoo rechazó el usuario o la clave')
  return uid
}

/** Facturas de cliente publicadas que no están pagadas del todo. */
async function pedirFacturas() {
  const uid = await autenticar()
  const filas = await xmlrpcCall('/xmlrpc/2/object', 'execute_kw', [
    ODOO_DB, uid, ODOO_API_KEY, 'account.move', 'search_read',
    [[['move_type', '=', 'out_invoice'], ['state', '=', 'posted'], ['payment_state', 'in', ['not_paid', 'partial']]]],
    { fields: ['partner_id', 'amount_residual', 'invoice_date_due', 'currency_id', 'name'] },
  ])
  const nombre = (v, otro) => (Array.isArray(v) ? v[1] : otro)
  return filas
    .filter(f => f.amount_residual > 0)
    .map(f => ({
      id: f.id, numero: f.name || '', cliente: nombre(f.partner_id, 'Sin cliente'),
      vence: f.invoice_date_due || null, saldo: Math.round(f.amount_residual * 100) / 100, moneda: nombre(f.currency_id, 'DOP'),
    }))
    .sort((a, b) => (a.vence || '9999').localeCompare(b.vence || '9999'))
}

function leerCache() {
  try {
    const c = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'))
    return Array.isArray(c.facturas) ? c : null
  } catch { return null }
}

/**
 * { configurado, al, facturas: [{ id, numero, cliente, vence, dias, saldo, moneda }], aviso? }
 * Se guarda en disco por `odoo.cache_horas`. Si Odoo falla y hay copia, se
 * devuelve la copia con `aviso`.
 */
async function getReceivables({ force = false } = {}) {
  if (!configurado()) return { configurado: false, al: null, facturas: [] }
  const dia = hoy()
  const salida = (c, aviso) => ({
    configurado: true, al: new Date(c.en).toISOString(), ...(aviso && { aviso }),
    facturas: c.facturas.map(f => ({ ...f, dias: f.vence ? diasEntre(dia, f.vence) : null })),
  })
  const cache = leerCache()
  if (!force && cache && Date.now() - cache.en < config.valor('odoo.cache_horas') * 3600_000) return salida(cache)
  try {
    const nuevo = { en: Date.now(), facturas: await pedirFacturas() }
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true })
    fs.writeFileSync(CACHE_FILE, JSON.stringify(nuevo))
    return salida(nuevo)
  } catch (e) {
    console.error('[odoo]', e.message)
    if (cache) return salida(cache, 'Odoo no respondió. Se muestra la última copia.')
    throw new HttpError(502, 'Odoo no respondió. Intenta de nuevo en unos minutos.')
  }
}

module.exports = { getReceivables }
