'use strict'
/** Tareas diarias. Corren al arrancar y cada 24 horas; una que falla no frena a las demás. */
const { ponerAlDia } = require('./facturas')
const { conciliarAvisos, marcarSinLiquidar } = require('./avisos')
const tasas = require('./tasas')

const DIA_MS = 24 * 3600_000

const TAREAS = {
  'períodos de facturas': ponerAlDia,
  'avisos que llegaron después de su estado': () => conciliarAvisos(),
  'avisos sin liquidar': () => marcarSinLiquidar(),
  'tasas de cambio': () => tasas.traer(), // solo las que faltan y las del mes en curso; respeta las puestas a mano
}

async function correrTareas() {
  for (const [nombre, tarea] of Object.entries(TAREAS)) {
    try { await tarea() } catch (err) { console.error(`[tareas] falló "${nombre}":`, err.message) }
  }
}

function iniciarTareas() {
  correrTareas()
  setInterval(correrTareas, DIA_MS).unref()
}

module.exports = { iniciarTareas, correrTareas }
