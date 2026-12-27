'use strict'
/**
 * Pool de MySQL. El esquema completo está en db/schema.sql.
 */
require('dotenv').config({ override: true, quiet: true }) // .env manda sobre lo que pm2 haya dejado en el entorno (ver server.js)
const mysql = require('mysql2/promise')

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST || 'localhost',
  port: Number(process.env.MYSQL_PORT) || 3306,
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE,
  waitForConnections: true,
  connectionLimit: 10,
  enableKeepAlive: true,
  keepAliveInitialDelay: 0,
  charset: 'utf8mb4', // sin esto las vistas fallan con "Illegal mix of collations"
  timezone: '+00:00',
  dateStrings: true,
})

// `||` concatena texto en vez de ser OR lógico. Las claves de fecha
// (substr(fecha,7,4)||'-'||...) dependen de esto: sin el modo dan 0/1 sin error.
pool.on('connection', conn => {
  conn.query("SET SESSION sql_mode = CONCAT(@@sql_mode, ',PIPES_AS_CONCAT')")
})

/**
 * Prueba la conexión y que existan las tablas al arrancar. Con la clave rechazada sale con 78, para que el
 * supervisor de procesos pueda no reintentar en bucle.
 */
async function verificarConexion() {
  try {
    await query('SELECT id FROM tr_movimientos LIMIT 1')
    console.log('[db] MySQL conectado:', process.env.MYSQL_DATABASE)
  } catch (err) {
    if (err.code === 'ER_NO_SUCH_TABLE') {
      console.error('[db] Faltan las tablas tr_*. Corre: npm run db:init')
      process.exit(1)
    }
    const auth = [1045, 1129, 1130].includes(err.errno) || /^ER_(ACCESS_DENIED|HOST_)/.test(err.code || '')
    console.error(
      `[db] No conecta [${auth ? 'AUTH' : 'RED/OTRO'}] code=${err.code} errno=${err.errno} ` +
      `host=${process.env.MYSQL_HOST} db=${process.env.MYSQL_DATABASE} user=${process.env.MYSQL_USER}: ${err.message}`)
    process.exit(auth ? 78 : 1)
  }
}

/** Mismas funciones sobre el pool o sobre una conexión en transacción. */
function funciones(ejecutor) {
  const query = async (sql, params = []) => (await ejecutor.execute(sql, params))[0]
  return {
    query,
    get: async (sql, params = []) => (await query(sql, params))[0],
    run: async (sql, params = []) => {
      const r = await query(sql, params)
      return { affectedRows: r.affectedRows, insertId: r.insertId, changedRows: r.changedRows || 0 }
    },
  }
}

const { query, get, run } = funciones(pool)

/**
 * Corre `fn(tx)` en una transacción. Adentro hay que usar `tx.query/get/run`:
 * llamar a `db.run` escribe por otra conexión y el rollback no lo deshace.
 */
async function transaction(fn) {
  const conn = await pool.getConnection()
  try {
    await conn.beginTransaction()
    const r = await fn(funciones(conn))
    await conn.commit()
    return r
  } catch (err) {
    await conn.rollback()
    throw err
  } finally {
    conn.release()
  }
}

module.exports = { pool, query, get, run, transaction, verificarConexion }
