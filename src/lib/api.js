/** Único punto de contacto con el servidor. No usar fetch() en otra parte. */
export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

/** Convierte { a: 1, b: null, c: [1,2] } en '?a=1&c=1,2'. Omite vacíos. */
export function query(params) {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params || {})) {
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue
    q.set(k, Array.isArray(v) ? v.join(',') : String(v))
  }
  const s = q.toString()
  return s ? `?${s}` : ''
}

async function pedir(ruta, { params, ...opciones } = {}) {
  let res
  try {
    res = await fetch(`/api${ruta}${query(params)}`, { cache: 'no-store', ...opciones })
  } catch (e) {
    if (e.name === 'AbortError') throw e
    throw new ApiError(0, 'No hay conexión con el servidor')
  }
  if (res.status === 401 && !ruta.startsWith('/auth')) window.dispatchEvent(new Event('sesion-vencida'))
  if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => null))?.error || `El servidor respondió ${res.status}`)
  return res
}

/** Baja un archivo con el nombre que pone el servidor. Un enlace directo mostraría el error en crudo. */
export async function descargar(ruta, params) {
  const res = await pedir(ruta, { params })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(await res.blob())
  a.download = /filename="?([^";]+)/.exec(res.headers.get('content-disposition') || '')?.[1] || 'descarga'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}

/**
 * api('/pagos', { params, method, body }) → JSON. Lanza ApiError con el mensaje
 * del servidor, listo para mostrar. `body` puede ser un objeto o un FormData.
 */
export async function api(ruta, { params, method, body, signal } = {}) {
  const esForm = body instanceof FormData
  const res = await pedir(ruta, {
    params, signal, method: method || (body === undefined ? 'GET' : 'POST'),
    headers: body !== undefined && !esForm ? { 'Content-Type': 'application/json' } : undefined,
    body: body === undefined || esForm ? body : JSON.stringify(body),
  })
  return res.json().catch(() => null)
}

/** Dirección para abrir o incrustar un archivo guardado. */
export const urlArchivo = id => `/api/archivos/${id}`
