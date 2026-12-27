'use strict'
/**
 * Dónde viven los documentos (estados, facturas, comprobantes). Nunca dentro del
 * repo: en un bucket privado de Cloudflare R2 si están las cuatro R2_* en el
 * entorno, y si no, en ARCHIVOS_DIR, una carpeta del servidor.
 *
 * `tr_files.ruta` es la llave en cualquiera de los dos (`bill-docs/x.pdf`), y solo
 * está puesta si el archivo se guardó.
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { AwsClient } = require('aws4fetch')

const DIR = path.resolve(process.env.ARCHIVOS_DIR || path.join(os.homedir(), 'home-ledger-files'))
const ESPERA_MS = 30_000

/** Extensiones que se guardan y se sirven. */
const TIPOS_ARCHIVO = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  csv: 'text/csv; charset=utf-8', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}
const extension = ruta => path.extname(ruta || '').slice(1).toLowerCase()

/** ¿Es una llave nuestra? Relativa, sin subir de carpeta ni nombres ocultos, y de un tipo conocido. */
function valida(ruta) {
  return typeof ruta === 'string' && !/[\0\\]/.test(ruta) && Object.hasOwn(TIPOS_ARCHIVO, extension(ruta)) && ruta.split('/').every(p => p && !p.startsWith('.'))
}

/** Archivos en una carpeta. Un enlace simbólico que apunte afuera no pasa. */
function enDisco(dir) {
  const real = async ruta => {
    try {
      const [base, r] = await Promise.all([fs.promises.realpath(dir), fs.promises.realpath(path.join(dir, ruta))])
      return r.startsWith(base + path.sep) && (await fs.promises.stat(r)).isFile() ? r : null
    } catch (e) {
      if (['ENOENT', 'ENOTDIR'].includes(e.code)) return null
      throw e
    }
  }
  return {
    nombre: dir,
    leer: async ruta => { const r = await real(ruta); return r && fs.promises.readFile(r) },
    pesar: async ruta => { const r = await real(ruta); return r && (await fs.promises.stat(r)).size },
    async guardar(ruta, datos) {
      const destino = path.join(dir, ruta)
      await fs.promises.mkdir(path.dirname(destino), { recursive: true, mode: 0o700 })
      // Primero aparte: un corte a mitad de la escritura no deja un documento a medias con su nombre.
      const temporal = `${destino}.${process.pid}.tmp`
      await fs.promises.writeFile(temporal, datos, { mode: 0o600 })
      await fs.promises.rename(temporal, destino)
    },
    borrar: async ruta => { const r = await real(ruta); if (r) await fs.promises.rm(r, { force: true }) },
  }
}

/** Archivos en R2, por su API compatible con S3. */
function enR2({ cuenta, bucket, llave, secreto }) {
  const cliente = new AwsClient({ accessKeyId: llave, secretAccessKey: secreto, service: 's3', region: 'auto', retries: 2 })
  const pedir = async (method, ruta, body) => {
    const url = `https://${cuenta}.r2.cloudflarestorage.com/${bucket}/${ruta.split('/').map(encodeURIComponent).join('/')}`
    const res = await cliente.fetch(url, { method, body, signal: AbortSignal.timeout(ESPERA_MS), headers: body && { 'content-type': TIPOS_ARCHIVO[extension(ruta)] } })
    if (res.status === 404 && method !== 'PUT') return null
    if (!res.ok) throw new Error(`R2 respondió ${res.status} a ${method} ${ruta}`)
    return res
  }
  return {
    nombre: `R2 (${bucket})`,
    leer: async ruta => { const r = await pedir('GET', ruta); return r && Buffer.from(await r.arrayBuffer()) },
    pesar: async ruta => { const r = await pedir('HEAD', ruta); return r && Number(r.headers.get('content-length')) },
    guardar: async (ruta, datos) => { await pedir('PUT', ruta, datos) },
    borrar: async ruta => { await pedir('DELETE', ruta) },
  }
}

const { R2_ACCOUNT_ID: cuenta, R2_BUCKET: bucket, R2_ACCESS_KEY_ID: llave, R2_SECRET_ACCESS_KEY: secreto } = process.env
const r2 = [cuenta, bucket, llave, secreto]
// A medias sería guardar en el disco creyendo que está en R2.
if (r2.some(Boolean) && !r2.every(Boolean)) throw new Error('Para usar R2 hacen falta R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID y R2_SECRET_ACCESS_KEY')
const almacen = r2.every(Boolean) ? enR2({ cuenta, bucket, llave, secreto }) : enDisco(DIR)

const exigir = ruta => { if (!valida(ruta)) throw new Error(`Ruta de archivo no válida: ${ruta}`); return ruta }

module.exports = {
  DIR, TIPOS_ARCHIVO, extension, valida, enDisco, enR2, nombre: almacen.nombre, enLaNube: r2.every(Boolean),
  /** Contenido, o null si no está. */
  leer: async ruta => (valida(ruta) ? almacen.leer(ruta) : null),
  /** Tamaño en bytes, o null si no está. */
  pesar: async ruta => (valida(ruta) ? almacen.pesar(ruta) : null),
  guardar: async (ruta, datos) => almacen.guardar(exigir(ruta), datos),
  borrar: async ruta => { if (valida(ruta)) await almacen.borrar(ruta) },
}
