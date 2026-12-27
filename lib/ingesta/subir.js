'use strict'
/** Archivo que se sube a mano (pantalla o terminal): lo lee el servicio externo y acá se guarda. */
const fs = require('fs')
const { HttpError } = require('../http')
const { createClient, bankStatementData } = require('../file-parsing-client')
const { extension, fuenteDe } = require('./preparar')
const { leerEstado, guardarEstado, cerrar } = require('./persistir')
const { guardarComprobante } = require('./comprobante')
const { enTransaccion } = require('./correos')

const FIRMAS = { pdf: '25504446', xls: 'd0cf11e0', xlsx: '504b0304' }

/** El módulo de estados primero; solo si no reconoce el documento se prueba como comprobante. */
async function leer(pedido) {
  const cliente = createClient()
  try {
    return bankStatementData(await cliente.parse(pedido))
  } catch (e) {
    if (e.code !== 'NO_PARSER_MATCHED' || pedido.template !== 'auto' || extension(pedido.fileName) !== 'pdf') throw e
    const { data } = await cliente.parse({ ...pedido, module: 'receipt' })
    return { comprobante: data, sinReconocer: e }
  }
}

/**
 * @param {object} o  { ruta, nombre, clave, plantilla }  el archivo de `ruta` no se mueve: se guarda una copia
 * @param {boolean} [o.simular]  solo lee: devuelve las líneas sin guardar nada
 */
async function importarArchivo({ ruta, nombre, clave, plantilla = 'auto', simular = false }) {
  const ext = extension(nombre)
  if (!fuenteDe(nombre)) throw new HttpError(400, 'Este tipo de archivo no se importa. Sube el PDF, CSV o Excel que da el banco.')
  const buffer = await fs.promises.readFile(ruta)
  if (!buffer.length) throw new HttpError(400, 'El archivo está vacío')
  if (FIRMAS[ext] && buffer.toString('hex', 0, 4) !== FIRMAS[ext]) throw new HttpError(400, `El contenido no es de un archivo .${ext}. Descárgalo de nuevo del banco.`)

  const leido = await leer({ buffer, fileName: nombre, template: plantilla, password: clave || process.env.PDF_PWD })
  if (leido.comprobante) {
    if (simular) return { clase: 'comprobante' }
    const r = await guardarComprobante({ data: leido.comprobante, nombre, original: ruta })
    if (!r) throw leido.sinReconocer
    return r
  }
  if (!leido.rows.length) throw new HttpError(422, 'El archivo se leyó, pero no trae movimientos')
  if (simular) return { clase: 'estado', plantilla: leido.template, filas: leido.rows }

  const estado = await leerEstado({
    nombre, ext, banco: leido.banco, cuenta: leido.cuenta, tarjeta: leido.card_last4, marca: leido.card_type,
    fechaCorte: leido.fecha_corte, facturacion: leido.billing, filas: leido.rows,
  })
  const e = await enTransaccion(tx => guardarEstado(tx, estado, ruta))
  return {
    clase: 'estado', id: e.archivoId, plantilla: leido.template, ya_estaba: e.yaEstaba, enlazado: e.enlazado, mes: e.mes, corte: e.fechaCorte, desde: e.desde, hasta: e.hasta,
    cuenta: e.cta.cuentaNombre, cuenta_id: e.cta.cuentaId, terminal: e.terminal,
    lineas: e.lineas, nuevos: e.nuevas, repetidos: e.repetidas, ignorados: e.ignoradas, ...await cerrar(e),
    factura: e.factura && { id: e.factura.instanceId, nombre: e.factura.templateName, creada: e.factura.action === 'created' },
  }
}

module.exports = { importarArchivo }
