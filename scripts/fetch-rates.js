#!/usr/bin/env node
'use strict'
/**
 * Trae las tasas de cambio que faltan (lib/tasas.js). Lo mismo que el botón de
 * Sistema → Tasas, para correrlo a mano o desde un cron.
 *
 *   npm run fetch-rates                         las que faltan y los dos últimos meses
 *   npm run fetch-rates -- --dry-run            dice qué cambiaría y no escribe
 *   npm run fetch-rates -- 2025-03 2025-04      esos meses, aunque estén corregidos a mano
 */
const db = require('../db')
const config = require('../lib/config')
const { esMes } = require('../lib/fechas')
const { traer } = require('../lib/tasas')

async function main() {
  const args = process.argv.slice(2)
  const dryRun = args.includes('--dry-run')
  const meses = args.filter(a => a !== '--dry-run')
  const malo = meses.find(m => !esMes(m))
  if (malo) throw new Error(`"${malo}" no es un mes (AAAA-MM)`)
  await config.cargar()
  const { cambios, sin_datos: sinDatos } = await traer({ meses: meses.length ? meses : undefined, dryRun })
  for (const c of cambios) console.log(`${c.mes}  ${c.antes === null ? 'nueva' : c.antes.toFixed(2)} → ${c.usd_dop.toFixed(2)}  (${c.fuente})`)
  console.log(`${cambios.length} ${cambios.length === 1 ? 'tasa cambia' : 'tasas cambian'}${dryRun ? ' (simulado, no se escribió nada)' : ''}`)
  if (sinDatos.length) console.warn(`Sin datos: ${sinDatos.join(', ')}`)
}

// Sin cerrar el pool el proceso no termina.
main().catch(e => { console.error(e.message); process.exitCode = 1 }).finally(() => db.pool.end())
