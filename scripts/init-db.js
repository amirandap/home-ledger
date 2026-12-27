'use strict'
/**
 * Crea las tablas y las categorías iniciales. No borra nada: se puede correr
 * todas las veces que haga falta.
 */
require('dotenv').config({ quiet: true })
const fs = require('fs')
const path = require('path')
const mysql = require('mysql2/promise')

const sql = nombre => fs.readFileSync(path.join(__dirname, '..', 'db', nombre), 'utf8')

async function main() {
  const conn = await mysql.createConnection({
    host: process.env.MYSQL_HOST || 'localhost',
    port: Number(process.env.MYSQL_PORT) || 3306,
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database: process.env.MYSQL_DATABASE,
    charset: 'utf8mb4',
    multipleStatements: true,
  })
  try {
    await conn.query(sql('schema.sql'))
    const [[{ n }]] = await conn.query('SELECT COUNT(*) AS n FROM tr_categorias')
    if (!n) await conn.query(sql('categorias.sql'))
    console.log('[db] Base lista')
  } finally {
    await conn.end()
  }
}

main().catch(err => {
  console.error('[db] No se pudo preparar la base:', err.message)
  process.exit(1)
})
