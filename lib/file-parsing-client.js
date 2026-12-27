'use strict'
/** Único transporte hacia el servicio que lee documentos. Contrato: docs/file-parsing-client.md. */
const { HttpError } = require('./http')

/** El mensaje va en español y listo para mostrar; `code` y `status` son los del servicio. */
class ParsingServiceError extends HttpError {
  constructor(message, status = 502, code = 'PARSING_SERVICE_ERROR', data = null) {
    super(status, message)
    this.name = 'ParsingServiceError'
    this.code = code
    this.data = data
  }
}

const MENSAJES = {
  PDF_PASSWORD_REQUIRED: 'El PDF tiene contraseña. Escríbela y vuelve a intentarlo.',
  NO_PARSER_MATCHED: 'No reconozco este documento. Si es de un banco conocido, elige el formato y vuelve a intentarlo.',
}
const invalida = data => new ParsingServiceError('El servicio que lee documentos respondió algo que no se entiende', 502, 'INVALID_PARSING_RESPONSE', data)

function errorDelServicio(status, body) {
  const detalle = typeof body?.error === 'string' ? body.error : body?.error?.message
  const code = body?.error?.code || body?.code
  const llave = [401, 403].includes(status) && 'El servicio que lee documentos rechazó la llave. Revisa FILE_PARSING_SERVICE_API_KEY en el servidor.'
  // Un 401 suyo no es una sesión vencida nuestra.
  return new ParsingServiceError(MENSAJES[code] || llave || `No se pudo leer el documento: ${detalle || `el servicio respondió ${status}`}`, llave ? 502 : status, code, body)
}

const configurado = () => !!process.env.FILE_PARSING_SERVICE_URL

function createClient({ baseUrl = process.env.FILE_PARSING_SERVICE_URL, apiKey = process.env.FILE_PARSING_SERVICE_API_KEY, fetchImpl = globalThis.fetch, timeoutMs = 120000 } = {}) {
  async function request(endpoint, init = {}) {
    if (!baseUrl) throw new ParsingServiceError('Falta configurar el servicio que lee documentos: define FILE_PARSING_SERVICE_URL en el servidor', 503, 'PARSING_SERVICE_NOT_CONFIGURED')
    let response
    try {
      response = await fetchImpl(`${baseUrl.replace(/\/$/, '')}${endpoint}`, {
        ...init, headers: apiKey ? { 'x-api-key': apiKey } : {}, signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      const tarde = ['TimeoutError', 'AbortError'].includes(error.name)
      throw new ParsingServiceError(tarde ? 'El servicio que lee documentos tardó demasiado. Vuelve a intentarlo.' : 'No hay conexión con el servicio que lee documentos. Vuelve a intentarlo en unos minutos.', 502, 'PARSING_SERVICE_UNAVAILABLE')
    }
    const body = await response.json().catch(() => null)
    if (!response.ok) throw errorDelServicio(response.status, body)
    if (!body) throw invalida()
    return body
  }
  return {
    modules: () => request('/v1/modules'),
    async parse({ buffer, fileName, module = 'bank-statement', parser = 'auto', template = 'auto', strategy = 'auto', options = {}, password } = {}) {
      const form = new FormData()
      form.append('file', new Blob([buffer]), fileName)
      for (const [key, value] of Object.entries({ module, parser, template, strategy })) form.append(key, value)
      form.append('options', JSON.stringify({ allowOcrFallback: true, ...options, ...(password ? { password } : {}) }))
      const body = await request('/v1/parse', { method: 'POST', body: form })
      if (typeof body.data !== 'object' || body.data === null) throw invalida(body)
      return body
    },
  }
}

const id = value => typeof value === 'object' && value ? value.id : value

/** Respuesta del módulo bank-statement → los campos de un estado de cuenta. */
function bankStatementData(response) {
  const data = response?.data || {}
  if (id(response?.module) !== 'bank-statement' || !Array.isArray(data.transactions)) throw invalida(response)
  if (response.needsReview || response.status === 'needs_review') {
    throw new ParsingServiceError('La lectura de este estado no es confiable y no se importó. Prueba con el archivo original del banco, no con una foto o un escaneo.', 422, 'PARSING_REVIEW_REQUIRED', response)
  }
  const issuer = data.issuer || {}
  const account = data.account || {}
  const first = data.transactions[0] || {}
  return {
    rows: data.transactions,
    banco: first.banco || issuer.name || issuer.id || null,
    cuenta: account.number || first.tarjeta_cuenta || account.maskedNumber || null,
    fecha_corte: data.statementDate || null,
    card_type: account.type || null,
    card_last4: account.maskedNumber?.replace(/\D/g, '').slice(-4) || null,
    billing: data.billing || null,
    template: id(response.template) || null,
  }
}

module.exports = { createClient, configurado, bankStatementData, ParsingServiceError }
