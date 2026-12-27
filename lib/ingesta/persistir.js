'use strict'
/**
 * Guarda un estado de cuenta ya leído, venga de n8n, de la pantalla o de la
 * terminal: resuelve la cuenta, agrega las líneas que faltan, registra el
 * archivo y crea la factura de la tarjeta. Todo en la transacción de quien llama.
 */
const fs = require('fs')
const path = require('path')
const { HttpError } = require('../http')
const { resolverCuenta, terminales, mismaCuenta, ultimos4 } = require('../cuentas')
const { reglaPara } = require('../reglas')
const { esISO, mesDe } = require('../fechas')
const { conciliarAvisos } = require('../avisos')
const facturas = require('../facturas')
const archivos = require('../archivos')
const { nombreBanco, comercioDe, prepararFila, separarNuevas, extension, fuenteDe, slug } = require('./preparar')
const { facturaDeTarjeta } = require('./factura-tarjeta')

const LOTE = 500
const MARCAS = { visa: 'VISA', amex: 'AMEX', americanexpress: 'AMEX', mastercard: 'MC', mc: 'MC' }
const signos = lista => lista.map(() => '?').join(',')
const sinRepetir = lista => [...new Set(lista.filter(Boolean))]

/**
 * Cuenta y terminal de una línea o de un estado. Una tarjeta que nadie ha
 * asignado recibe un terminal propio ('VISA-1234'): con el nombre del banco a
 * secas caería en la cuenta de ahorro que usa ese mismo nombre.
 */
async function ubicar({ banco, cuenta, tarjeta, marca, fechaCorte }) {
  const nombre = nombreBanco(banco) || 'Sin banco'
  const cta = await resolverCuenta({ banco: nombre, cuenta, tarjetaCuenta: tarjeta, fechaCorte })
  const todos = await terminales()
  let terminal = cta.terminal
  if (!terminal) {
    const u4 = ultimos4(tarjeta) || ultimos4(cuenta)
    const prefijo = MARCAS[slug(marca).replace(/-/g, '')] || (todos.some(t => t.terminal === nombre) ? nombre : null)
    terminal = u4 && prefijo ? `${prefijo}-${u4}` : nombre
  }
  const propios = cta.cuentaId ? todos.filter(t => t.cuenta_id === cta.cuentaId).map(t => t.terminal) : [terminal]
  const numeros = sinRepetir([cuenta, tarjeta, cta.numeroCuenta, ...propios.map(ultimos4)])
  return {
    cta, terminal, propios, numeros, bancos: sinRepetir([...propios, nombre]),
    /**
     * ¿Esa fila guardada es de esta cuenta? El nombre del banco puede ser el
     * terminal de una cuenta de ahorro y también lo que quedó en tarjetas mal
     * importadas: ahí decide el número. `delArchivo` son los otros números que el
     * archivo trae bajo esta cuenta (tarjetas adicionales).
     */
    contiene(bancoFila, numeroFila, delArchivo) {
      if (propios.includes(bancoFila) && delArchivo?.has(numeroFila)) return true
      const suyo = numeros.some(n => mismaCuenta(numeroFila, n))
      return propios.includes(bancoFila) ? !!ultimos4(bancoFila) || suyo || !ultimos4(numeroFila) : suyo
    },
  }
}

/** El registro de ese mismo estado si ya había entrado, por correo o a mano. */
async function buscarArchivo(tx, { doc, fuente, nombre, fechaCorte, desde, hasta, repetidas }) {
  const filas = await tx.query(`SELECT * FROM tr_files WHERE file_type = 'estado' AND (file_name = ? OR banco IN (${signos(doc.bancos)})) ORDER BY id`, [nombre, ...doc.bancos])
  const deRepetidas = new Set(repetidas.map(r => r.file_id))
  return filas.find(f => f.file_name === nombre) || filas.find(f => {
    if ((f.tipo_fuente || fuenteDe(f.file_name)) !== fuente || !doc.contiene(f.banco, f.cuenta)) return false
    if (!f.mes_estado && !f.fecha_desde) return deRepetidas.has(f.id) // importado sin fechas: lo delatan sus líneas
    if (!fechaCorte) return f.fecha_desde === desde && f.fecha_hasta === hasta
    return esISO(f.fecha_corte) ? f.fecha_corte === fechaCorte : f.mes_estado === mesDe(fechaCorte)
  })
}

/**
 * Ubica el estado y sus líneas y busca la regla de cada una. Va antes de abrir la
 * transacción: consultar el pool con una abierta lo agota cuando n8n manda muchos a la vez.
 * @param {object} estado  { nombre, ext, banco, cuenta, tarjeta, marca, fechaCorte, facturacion, filas }
 */
async function leerEstado({ nombre, ext = extension(nombre), banco, cuenta, tarjeta, marca, fechaCorte, facturacion, filas: lineas }) {
  const fuente = fuenteDe(nombre, ext)
  const filas = lineas.map(f => prepararFila(f, lineas[0]?.moneda || undefined)).filter(Boolean)
  if (!filas.length) throw new HttpError(400, 'Ninguna línea del archivo trae una fecha y un monto válidos')
  const corte = String(fechaCorte || '').slice(0, 10)
  const estado = {
    nombre, ext, fuente, facturacion: facturacion || {}, filas, cuenta: cuenta || filas[0].tarjeta_cuenta,
    fechaCorte: esISO(corte) ? corte : null, ignoradas: lineas.length - filas.length,
  }
  const doc = await ubicar({ banco: banco || filas[0].banco, cuenta: estado.cuenta, tarjeta: tarjeta || filas[0].tarjeta_cuenta, marca, fechaCorte: estado.fechaCorte })

  // Un CSV puede traer varias cuentas. En un PDF manda el encabezado: las tarjetas adicionales van a la misma.
  const lugares = new Map([[doc.terminal, { ...doc, filas: [], delArchivo: new Set() }]])
  const porNumero = new Map()
  for (const f of filas) {
    let lugar = doc
    const numero = f.tarjeta_cuenta
    if (fuente !== 'pdf' && numero && !doc.numeros.some(n => mismaCuenta(n, numero))) {
      if (!porNumero.has(numero)) porNumero.set(numero, await ubicar({ banco: f.banco || banco, cuenta: numero, fechaCorte: estado.fechaCorte }))
      if (porNumero.get(numero).cta.cuentaId || !doc.cta.cuentaId) lugar = porNumero.get(numero)
    }
    const comercio = comercioDe(f.concepto)
    const regla = await reglaPara(comercio === f.concepto ? comercio : `${comercio} ${f.concepto}`)
    if (!lugares.has(lugar.terminal)) lugares.set(lugar.terminal, { ...lugar, filas: [], delArchivo: new Set() })
    const destino = lugares.get(lugar.terminal)
    if (numero) destino.delArchivo.add(numero)
    destino.filas.push({ ...f, banco: lugar.terminal, tarjeta_cuenta: numero || estado.cuenta || null, categoria_id: regla?.categoria_id ?? null, plantilla_id: regla?.bill_template_id ?? null })
  }
  return { ...estado, doc, lugares: [...lugares.values()].filter(l => l.filas.length) }
}

/**
 * @param tx        transacción abierta
 * @param {object} estado    lo que devuelve leerEstado()
 * @param {string} [original]  archivo en disco que se guarda con el estado
 */
async function guardarEstado(tx, { nombre, ext, fuente, facturacion, filas, cuenta, fechaCorte, ignoradas, doc, lugares }, original) {
  const nuevas = []
  const repetidas = []
  const fechas = sinRepetir(filas.map(f => f.fecha))
  for (const l of lugares) {
    const guardadas = await tx.query(
      `SELECT id, fecha, concepto, monto, moneda, banco, tarjeta_cuenta, file_id FROM tr_movimientos WHERE fecha IN (${signos(fechas)}) AND monto IS NOT NULL AND banco IN (${signos(l.bancos)}) ORDER BY id`,
      [...fechas, ...l.bancos])
    const r = separarNuevas(l.filas, guardadas.filter(g => l.contiene(g.banco, g.tarjeta_cuenta, l.delArchivo)))
    nuevas.push(...r.nuevas)
    repetidas.push(...r.repetidas)
  }

  // ── Archivo ──
  const dias = filas.map(f => f.iso).sort()
  const [desde, hasta] = [dias[0], dias[dias.length - 1]]
  const quien = slug(doc.terminal) + (ultimos4(doc.terminal) ? '' : `-${ultimos4(cuenta) || 'x'}`)
  const nombreFinal = `${quien}_${fechaCorte || `${desde}_${hasta}`}.${ext}`
  const previo = await buscarArchivo(tx, { doc, fuente, nombre: nombreFinal, fechaCorte, desde, hasta, repetidas })
  const datos = {
    banco: doc.terminal, cuenta: cuenta || previo?.cuenta || null, moneda: filas[0].moneda, tipo_fuente: fuente,
    tx_count: filas.length, fecha_desde: desde, fecha_hasta: hasta, mes_estado: fechaCorte ? mesDe(fechaCorte) : previo?.mes_estado || mesDe(hasta), fecha_corte: fechaCorte ?? previo?.fecha_corte ?? null,
    fecha_limite_pago: facturacion.fechaLimitePago ?? previo?.fecha_limite_pago ?? null,
    pago_minimo_dop: facturacion.pagoMinimoDop ?? previo?.pago_minimo_dop ?? null, pago_minimo_usd: facturacion.pagoMinimoUsd ?? previo?.pago_minimo_usd ?? null,
    balance_corte_dop: facturacion.balanceCorteDop ?? previo?.balance_corte_dop ?? null, balance_corte_usd: facturacion.balanceCorteUsd ?? previo?.balance_corte_usd ?? null,
  }
  if (!previo || original) Object.assign(datos, { file_name: nombreFinal, original_file_name: nombre })
  if (original) datos.mime_type = archivos.TIPOS_ARCHIVO[ext]
  const columnas = Object.keys(datos)
  let archivoId = previo?.id
  if (archivoId) {
    await tx.run(`UPDATE tr_files SET ${columnas.map(c => `${c} = ?`).join(', ')}, fecha_importacion = UTC_TIMESTAMP() WHERE id = ?`, [...Object.values(datos), archivoId])
  } else {
    archivoId = (await tx.run(`INSERT INTO tr_files (file_type, fecha_importacion, ${columnas.join(', ')}) VALUES ('estado', UTC_TIMESTAMP(), ${signos(columnas)})`, Object.values(datos))).insertId
  }
  if (facturacion.totalPagosDop != null || facturacion.totalPagosUsd != null) {
    await tx.run('UPDATE tr_files SET total_pagos_dop = ?, total_pagos_usd = ? WHERE id = ?', [facturacion.totalPagosDop ?? null, facturacion.totalPagosUsd ?? null, archivoId])
  }

  // ── Movimientos ──
  const porVincular = await insertarFilas(tx, nuevas, archivoId)
  const sueltas = repetidas.filter(r => !r.file_id).map(r => r.id)
  if (sueltas.length) await tx.run(`UPDATE tr_movimientos SET file_id = ? WHERE id IN (${signos(sueltas)})`, [archivoId, ...sueltas])

  const factura = await facturaDeTarjeta(tx, { numeros: sinRepetir([...doc.numeros, ...doc.propios]), banco: doc.terminal, fechaCorte, facturacion, archivoId })

  if (original) {
    const ruta = (archivos.valida(previo?.ruta) && archivos.extension(previo.ruta) === ext) ? previo.ruta : path.posix.join(...mesDe(fechaCorte || hasta).split('-'), nombreFinal)
    const contenido = await fs.promises.readFile(original)
    await archivos.guardar(ruta, contenido)
    await tx.run('UPDATE tr_files SET ruta = ?, file_size_bytes = ? WHERE id = ?', [ruta, contenido.length, archivoId])
  }

  return {
    archivoId, terminal: doc.terminal, cta: doc.cta, fuente, fechaCorte, mes: datos.mes_estado, desde, hasta,
    lineas: filas.length, nuevas: nuevas.length, repetidas: repetidas.length, ignoradas,
    yaEstaba: !!previo, enlazado: !!(original && previo && !previo.ruta), factura, porVincular,
  }
}

/** Devuelve los que su regla une a una factura recurrente. */
async function insertarFilas(tx, filas, archivoId) {
  const porVincular = []
  for (let i = 0; i < filas.length; i += LOTE) {
    const lote = filas.slice(i, i + LOTE)
    const { insertId } = await tx.run(`
      INSERT INTO tr_movimientos (fecha, fecha_us, concepto, concepto_norm, monto, moneda, banco, tarjeta_cuenta, destino, total, tipo, categoria_id, file_id)
      VALUES ${lote.map(() => `(${signos(Array(13).fill())})`).join(', ')}`,
    lote.flatMap(f => [f.fecha, f.fecha_us, f.concepto, f.concepto_norm, f.monto, f.moneda, f.banco, f.tarjeta_cuenta, f.destino, f.total, f.tipo, f.categoria_id, archivoId]))
    if (!lote.some(f => f.plantilla_id)) continue
    const ids = await tx.query('SELECT id FROM tr_movimientos WHERE file_id = ? AND id >= ? ORDER BY id', [archivoId, insertId])
    lote.forEach((f, j) => { if (f.plantilla_id && ids[j]) porVincular.push({ movimientoId: ids[j].id, plantillaId: f.plantilla_id }) })
  }
  return porVincular
}

/**
 * Lo que sigue a guardar un estado, ya confirmado en la base: une pagos con sus
 * facturas y concilia avisos. Si algo falla el estado queda guardado igual; se
 * puede repetir desde Sistema → Conciliación.
 */
async function cerrar({ archivoId, porVincular }) {
  const intento = promesa => promesa.catch(e => { console.error(`[ingesta] archivo ${archivoId}:`, e.message); return null })
  let vinculados = 0
  for (const { movimientoId, plantillaId } of porVincular) if (await intento(facturas.vincularPorRegla(movimientoId, plantillaId))) vinculados++
  const { conciliados = 0, divergentes = 0 } = await intento(conciliarAvisos({ archivoId })) || {}
  return { vinculados, conciliados, divergentes }
}

module.exports = { ubicar, leerEstado, guardarEstado, cerrar }
