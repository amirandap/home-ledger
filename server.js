'use strict'
/**
 * Punto de entrada. La aplicación se arma en app.js.
 *
 * `override: true`: .env manda sobre lo que el gestor de procesos haya dejado
 * en el entorno.
 */
require('dotenv').config({ override: true, quiet: true })

const { crearApp } = require('./app')
const db = require('./db')
const config = require('./lib/config')
const { avisarConfiguracion } = require('./middleware/auth')
const { iniciarTareas } = require('./lib/tareas')

const PORT = Number(process.env.PORT) || 3001

async function iniciar() {
  avisarConfiguracion()
  await db.verificarConexion()
  await config.cargar()
  crearApp().listen(PORT, process.env.HOST || '127.0.0.1', () => {
    console.log(`Home Ledger en http://localhost:${PORT}`)
    iniciarTareas()
  })
}

iniciar()
