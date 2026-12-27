'use strict'
/** De las líneas que entrega el parser a filas de `movimientos`. Funciones puras. */
const { esISO, isoDeDmy, dmyDeIso, mdyDeIso } = require('../fechas')
const { normalizarConcepto } = require('../reglas')
const { TIPOS } = require('../movimientos')

const sinAcentos = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')

// El parser manda el id del banco o un alias; las cuentas de ahorro guardan este nombre.
const BANCOS = {
  popular: 'Banco Popular Dominicano', bpd: 'Banco Popular Dominicano',
  banreservas: 'Banreservas', reservas: 'Banreservas',
  scotiabank: 'Scotiabank', scotia: 'Scotiabank',
  santacruz: 'Banco Santa Cruz', bsc: 'Banco Santa Cruz',
  lopezharo: 'Banco López de Haro', blh: 'Banco López de Haro',
  promerica: 'Banco Promerica', banesco: 'Banesco', caribe: 'Banco Caribe', apap: 'APAP',
  bhd: 'Banco BHD', bhdleon: 'Banco BHD', citibank: 'Citibank', citi: 'Citibank',
}
function nombreBanco(banco) {
  const clave = sinAcentos(banco).toLowerCase().replace(/\b(banco|dominicano|de)\b/g, '').replace(/[^a-z0-9]/g, '')
  return BANCOS[clave] || banco || null
}

// Letras a los lados, no \b: 'Lauberto' contiene 'uber' y no es Uber.
const COMERCIOS = [
  [/(?<![a-z])uber[^a-z]*eats(?![a-z])/i, 'Uber Eats'],
  [/(?<![a-z])uber[^a-z]*one(?![a-z])/i, 'Uber One'],
  [/(?<![a-z])uber(?![a-z])/i, 'Uber'],
]
/** Nombre común de un comercio que llega escrito de muchas formas. Sirve para agrupar, no reemplaza al concepto. */
const comercioDe = concepto => COMERCIOS.find(([re]) => re.test(concepto))?.[1] || concepto

// 'MB a <persona>' (transferencia desde el celular) siempre sale; el CSV de Popular la trae en positivo.
const SALIDA_MOVIL = /(?:^|[^a-z])MB\s+a(?![a-z])/i

/** Una línea del parser lista para guardar, o null si no trae fecha o monto válidos. */
function prepararFila(f, moneda = 'DOP') {
  const iso = esISO(f?.fecha) ? f.fecha : isoDeDmy(f?.fecha)
  let monto = typeof f?.monto === 'string' && f.monto.trim() ? Number(f.monto.replace(/,/g, '')) : f?.monto
  if (!esISO(iso) || typeof monto !== 'number' || !Number.isFinite(monto)) return null
  const concepto = String(f.concepto ?? '').trim()
  let tipo = TIPOS.includes(f.tipo) ? f.tipo : null
  if (monto > 0 && SALIDA_MOVIL.test(concepto)) {
    monto = -monto
    if (tipo === 'ingreso') tipo = 'gasto'
  }
  return {
    iso, fecha: dmyDeIso(iso), fecha_us: f.fecha_us || mdyDeIso(iso), concepto, concepto_norm: normalizarConcepto(comercioDe(concepto)),
    monto, moneda: String(f.moneda || moneda).toUpperCase(), tipo: tipo || (monto > 0 ? 'ingreso' : 'gasto'),
    banco: f.banco || null, tarjeta_cuenta: f.tarjeta_cuenta ? String(f.tarjeta_cuenta) : null, destino: f.destino || null, total: f.total ?? null,
  }
}

// ── Cargos repetidos ────────────────────────────────────────────────────────
// Por qué se numeran: lib/ingesta/README.md

const LARGO = 115 // el índice único mira 120 letras del concepto: las otras cinco son para ' (99)'
const clave = s => sinAcentos(s).toUpperCase().slice(0, 120).trim()
const base = s => clave(clave(s).replace(/ \(\d+\)$/, '').slice(0, LARGO))

/** El concepto con el primer número libre: 'UBER TRIP', 'UBER TRIP (2)'… Anota el elegido en `usados`. */
function numerar(concepto, usados) {
  let texto = concepto
  for (let n = 2; usados.has(clave(texto)); n++) texto = `${concepto.slice(0, LARGO).trimEnd()} (${n})`
  usados.add(clave(texto))
  return texto
}

/**
 * Compara las líneas de un archivo con lo que ya hay en la base (de las mismas
 * cuentas y fechas). Cada fila guardada cubre UNA línea: si el archivo trae tres
 * viajes iguales y hay uno, faltan dos.
 */
function separarNuevas(filas, guardadas) {
  const grupos = new Map()
  const grupo = (iso, monto) => {
    const k = `${iso}|${monto.toFixed(2)}`
    if (!grupos.has(k)) grupos.set(k, { libres: [], usados: new Set() })
    return grupos.get(k)
  }
  for (const g of guardadas) {
    const destino = grupo(isoDeDmy(g.fecha), g.monto)
    destino.libres.push(g)
    destino.usados.add(clave(g.concepto))
  }
  const repetidas = []
  let faltan = filas
  for (const igual of [
    (g, f) => clave(g.concepto) === clave(f.concepto),
    (g, f) => base(g.concepto) === base(f.concepto),
    (g, f) => clave(g.concepto) === clave(comercioDe(f.concepto)), // antes se guardaba 'Uber' en vez del texto del banco
  ]) {
    faltan = faltan.filter(f => {
      const { libres } = grupo(f.iso, f.monto)
      const i = libres.findIndex(g => (g.moneda || 'DOP') === f.moneda && igual(g, f))
      if (i < 0) return true
      repetidas.push(libres.splice(i, 1)[0])
      return false
    })
  }
  return { nuevas: faltan.map(f => ({ ...f, concepto: numerar(f.concepto, grupo(f.iso, f.monto).usados) })), repetidas }
}

// ── Archivos ────────────────────────────────────────────────────────────────

const FUENTES = { pdf: 'pdf', csv: 'csv', xls: 'xls', xlsx: 'xls' }
const extension = nombre => /\.([^.]+)$/.exec(nombre || '')?.[1].toLowerCase() || ''
const fuenteDe = (nombre, ext) => FUENTES[String(ext || extension(nombre)).toLowerCase()] || null

const slug = s => sinAcentos(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

module.exports = { nombreBanco, comercioDe, prepararFila, numerar, separarNuevas, clave, base, extension, fuenteDe, slug }
