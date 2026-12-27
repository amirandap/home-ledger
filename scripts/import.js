#!/usr/bin/env node
'use strict'
/**
 * Importa estados de cuenta desde la terminal, igual que Cuentas → Subir. Los
 * archivos originales se quedan donde están: se guarda una copia.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true })
const fs = require('fs')
const path = require('path')
const { parseArgs } = require('util')

const AYUDA = `Uso: npm run import -- <archivo o carpeta> [opciones]

  --save             guarda en la base. Sin esto solo muestra lo que leyó
  --template <id>    formato del banco (por defecto lo detecta)
  --password <clave> contraseña del PDF (por defecto PDF_PWD)
  --list-templates   formatos disponibles`

function archivosDe(ruta) {
  if (fs.statSync(ruta).isFile()) return [ruta]
  return fs.readdirSync(ruta, { withFileTypes: true, recursive: true })
    .filter(e => e.isFile() && /\.(pdf|csv|xlsx?)$/i.test(e.name) && !e.name.startsWith('.'))
    .map(e => path.join(e.parentPath, e.name)).sort()
}

async function main() {
  const { values: op, positionals: [destino] } = parseArgs({
    allowPositionals: true,
    options: { save: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, template: { type: 'string' }, password: { type: 'string' }, 'list-templates': { type: 'boolean' } },
  })
  if (op['list-templates']) {
    const { modules = [] } = await require('../lib/file-parsing-client').createClient().modules()
    console.table((modules.find(m => (m.id || m.module) === 'bank-statement')?.templates || []).map(t => ({ id: t.id, nombre: t.name, tipos: (t.fileTypes || []).join(', ') })))
    return
  }
  if (!destino) { console.log(AYUDA); process.exitCode = 1; return }

  const { importarArchivo } = require('../lib/ingesta/subir')
  const db = require('../db')
  const simular = !op.save || op['dry-run']
  let fallos = 0
  try {
    await require('../lib/config').cargar()
    for (const ruta of archivosDe(path.resolve(destino))) {
      try {
        const r = await importarArchivo({ ruta, nombre: path.basename(ruta), clave: op.password, plantilla: op.template, simular })
        console.log(`${path.relative(process.cwd(), ruta)}: ${resumen(r, simular)}`)
      } catch (e) {
        fallos++
        console.error(`${path.relative(process.cwd(), ruta)}: ${e.message}`)
      }
    }
  } finally { await db.pool.end() }
  if (simular) console.log('\nNo se guardó nada. Agrega --save para importar.')
  if (fallos) process.exitCode = 1
}

function resumen(r, simular) {
  if (r.clase === 'comprobante') return simular ? 'comprobante' : `comprobante ${r.movimiento ? `unido a ${r.movimiento.concepto}` : 'guardado sin movimiento'}`
  if (simular) return `${r.filas.length} líneas (${r.plantilla})\n${r.filas.slice(0, 3).map(f => `    ${f.fecha}  ${f.concepto}  ${f.monto}`).join('\n')}`
  return `${r.cuenta || r.terminal} ${r.mes}: ${r.nuevos} nuevos, ${r.repetidos} repetidos, ${r.conciliados + r.divergentes} avisos conciliados${r.ignorados ? `, ${r.ignorados} sin leer` : ''}`
}

main().catch(e => { console.error(e.message); process.exitCode = 1 })
