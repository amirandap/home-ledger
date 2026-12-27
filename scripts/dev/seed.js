'use strict'
/**
 * Datos SINTÉTICOS para desarrollo local. Borra y vuelve a llenar la base.
 *
 *   npm run db:dev        carga db/schema.sql + este seed
 *
 * Se niega a correr si el host no es local o si el nombre de la base no
 * contiene "dev" o "test": este archivo empieza vaciando tablas.
 * Las fechas son relativas a hoy, así que el tablero siempre tiene un mes en
 * curso, pagos por vencer y avisos recientes. El azar usa semilla fija.
 */
require('dotenv').config()
const fs = require('fs')
const path = require('path')
const mysql = require('mysql2/promise')

const HOST = process.env.MYSQL_HOST || 'localhost'
const DB = process.env.MYSQL_DATABASE || ''
if (!['localhost', '127.0.0.1', '::1'].includes(HOST) || !/(dev|test)/i.test(DB) || process.env.NODE_ENV === 'production') {
  console.error(`[seed] Rechazado: destino ${HOST}/${DB || '(sin base)'} no parece una base local de desarrollo.`)
  process.exit(1)
}

// ── Utilidades ───────────────────────────────────────────────────────────────
let seed = 20260823
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
const between = (a, b) => a + rnd() * (b - a)
const pick = arr => arr[Math.floor(rnd() * arr.length)]
const money = (a, b) => Math.round(between(a, b) * 100) / 100
const pad = n => String(n).padStart(2, '0')
const dmy = d => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`
const mdy = d => `${pad(d.getMonth() + 1)}/${pad(d.getDate())}/${d.getFullYear()}`
const deDmy = t => new Date(+t.slice(6), +t.slice(3, 5) - 1, +t.slice(0, 2))
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const ym = d => iso(d).slice(0, 7)
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const lastDay = (y, m) => new Date(y, m + 1, 0).getDate()
const day = (y, m, d) => new Date(y, m, Math.min(d, lastDay(y, m)))

const now = new Date()
const HOY = new Date(now.getFullYear(), now.getMonth(), now.getDate())
const MESES = 14
const meses = Array.from({ length: MESES }, (_, i) => new Date(HOY.getFullYear(), HOY.getMonth() - (MESES - 1 - i), 1))

// ── Catálogos ────────────────────────────────────────────────────────────────
const CATEGORIAS = [
  [1, 'Alquiler', null], [2, 'Transporte', null], [3, 'Delivery', null], [4, 'Restaurantes', null],
  [5, 'Supermercados', null], [6, 'Farmacia', null], [7, 'Online/PayPal', null], [8, 'Servicios', null],
  [9, 'Combustible', null], [10, 'Educación', null], [11, 'Salud', null], [12, 'Transferencia', null],
  [365, 'Personal', null], [366, 'Negocio', null], [566, 'Suscripciones Apple', 11], [13, 'Dental', 11],
  [906, 'Bancos', null], [947, 'Imp Transf', 906], [1416, 'Pago Tarjeta', 906], [1417, 'Hogar', null],
  [14, 'Créditos Promo', 906], [15, 'Pagos a Terceros', 12], [1642, 'Suscripciones', null],
  [16, 'Empleados', null], [17, 'Jardinería', 16], [1710, 'Salario', null], [1711, 'Internet y teléfono', 8],
  [1712, 'Electricidad', 8],
]
const COLORES = { 1: '#7c5cd6', 2: '#2f7ed8', 3: '#e0662b', 4: '#d14f86', 5: '#1f9e74', 6: '#3aa6a0', 7: '#b58900', 8: '#5b8def', 9: '#c2571a', 10: '#8a63d2', 11: '#d9534f', 12: '#7a8794', 365: '#a8672f', 366: '#2d6a9f', 906: '#66727f', 1417: '#4a9d5b', 1642: '#b04fa0', 16: '#8d7a34', 1710: '#2e8b57' }
const CUENTAS = [
  // id, nombre, numero, banco, moneda, tipo, saldo_inicial, anclada
  [1, 'Scotiabank Ahorro', '10000001', 'Scotiabank', 'DOP', 'banco', 212400, true],
  [2, 'Banreservas Nómina', '20000002', 'Banreservas', 'DOP', 'banco', 96350, true],
  [3, 'Popular Corriente', '30000003', 'Banco Popular Dominicano', 'DOP', 'banco', 0, false],
  [4, 'Scotiabank Amex', '40000004', 'Scotiabank', 'DOP', 'tarjeta', 0, false],
  [5, 'Scotiabank Visa', '50000005', 'Scotiabank', 'DOP', 'tarjeta', 0, false],
  [6, 'Popular Mastercard', '60000006', 'Banco Popular Dominicano', 'DOP', 'tarjeta', 0, false],
]
const mesCambio = ym(meses[7])
const mesAntes = ym(meses[6])
const TERMINALES = [
  // banco, cuenta_id, vigente, desde, hasta
  ['Scotiabank', 1, 1, null, null], ['Banreservas', 2, 1, null, null], ['Banco Popular Dominicano', 3, 1, null, null],
  ['AMEX-1001', 4, 0, null, mesAntes], ['AMEX-1002', 4, 1, mesCambio, null],
  ['VISA-2001', 5, 1, null, null], ['MC-3001', 6, 1, null, null],
]
const TARJETAS = [
  { cuenta: 4, corte: 12, pago: 6, limRd: 350000, limUs: 6000, terminal: m => (ym(m) >= mesCambio ? 'AMEX-1002' : 'AMEX-1001'), peso: 0.46 },
  { cuenta: 5, corte: 20, pago: 14, limRd: 180000, limUs: 3000, terminal: () => 'VISA-2001', peso: 0.34 },
  { cuenta: 6, corte: 5, pago: 28, limRd: 120000, limUs: 2000, terminal: () => 'MC-3001', peso: 0.2 },
]
// concepto, categoria, min, max, veces al mes, moneda
const CONSUMOS = [
  ['SUPERMERCADO NACIONAL 27', 5, 2400, 9800, 4, 'DOP'], ['JUMBO LUPERON', 5, 1800, 7600, 2, 'DOP'],
  ['BRAVO SUPERMERCADOS', 5, 900, 4200, 2, 'DOP'], ['PEDIDOSYA', 3, 450, 1650, 9, 'DOP'],
  ['UBER EATS HELP.UBER.COM', 3, 520, 1900, 5, 'DOP'], ['UBER TRIP HELP.UBER.COM', 2, 180, 620, 8, 'DOP'],
  ['TOTAL ESTACION KENNEDY', 9, 1800, 3400, 4, 'DOP'], ['SHELL WINSTON CHURCHILL', 9, 1600, 3100, 1, 'DOP'],
  ['FARMACIA CAROL', 6, 380, 3900, 3, 'DOP'], ['LA CASSINA RESTAURANTE', 4, 2200, 7800, 1, 'DOP'],
  ['STARBUCKS BLUE MALL', 4, 320, 890, 4, 'DOP'], ['EL MESON DE LA CAVA', 4, 3200, 9200, 1, 'DOP'],
  ['IKEA SANTO DOMINGO', 1417, 1500, 12800, 1, 'DOP'], ['FERRETERIA AMERICANA', 1417, 650, 5400, 1, 'DOP'],
  ['NETFLIX.COM', 1642, 15.99, 15.99, 1, 'USD'], ['SPOTIFY P1A2B3', 1642, 11.99, 11.99, 1, 'USD'],
  ['APPLE.COM/BILL', 566, 9.99, 9.99, 2, 'USD'], ['OPENAI CHATGPT', 366, 20, 20, 1, 'USD'],
  ['AMAZON MKTPL', 7, 18, 140, 2, 'USD'], ['PAYPAL *DIGITALOCEAN', 366, 48, 62, 1, 'USD'],
  ['LAVANDERIA REAL', null, 480, 1400, 2, 'DOP'], ['PARQUEO AGORA MALL', 2, 100, 300, 3, 'DOP'],
  ['COMERCIO SIN IDENTIFICAR 0421', null, 300, 3800, 2, 'DOP'],
]
const FACTURAS = [
  // id, nombre, proveedor, cat, moneda, monto, variable, dia, autopago, tipo, cuenta desde la que se paga
  [1, 'Alquiler', 'Inmobiliaria Demo', 1, 'DOP', 48500, 0, 5, 0, 'gasto', 'Banreservas'],
  [2, 'Electricidad', 'EDESUR', 1712, 'DOP', 6200, 1, 18, 0, 'gasto', 'Banreservas'],
  [3, 'Internet y móvil', 'Altice', 1711, 'DOP', 4650, 0, 22, 1, 'gasto', 'Scotiabank'],
  [4, 'Curso de inglés', 'Academia Demo', 10, 'DOP', 18500, 0, 3, 0, 'gasto', 'Banreservas'],
  [5, 'Plan dental', 'Clínica Demo', 13, 'DOP', 9000, 0, 27, 0, 'gasto', 'Scotiabank'],
  [6, 'Jardinería', 'Empleado Demo', 17, 'DOP', 22000, 0, 30, 0, 'gasto', 'Banreservas'],
  [7, 'Mantenimiento residencial', 'Residencial Demo', 1417, 'DOP', 5500, 0, 10, 0, 'gasto', 'Scotiabank'],
  [8, 'Salario primera quincena', 'Empresa Demo', 1710, 'DOP', 98500, 0, 15, 0, 'ingreso', 'Banreservas'],
  [9, 'Salario segunda quincena', 'Empresa Demo', 1710, 'DOP', 98500, 0, 30, 0, 'ingreso', 'Banreservas'],
  [10, 'Seguro del vehículo', 'Seguros Demo', 2, 'DOP', 27400, 0, 8, 0, 'gasto', 'Scotiabank'],
]
const FACTURA_TARJETA = { 4: 21, 5: 22, 6: 23 }

async function main() {
  const conn = await mysql.createConnection({
    host: HOST, port: Number(process.env.MYSQL_PORT) || 3306, user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD, database: DB, charset: 'utf8mb4', multipleStatements: true, dateStrings: true,
  })
  const ins = async (tabla, cols, filas) => {
    for (let i = 0; i < filas.length; i += 400) {
      const lote = filas.slice(i, i + 400)
      await conn.query(`INSERT IGNORE INTO ${tabla} (${cols.join(',')}) VALUES ?`, [lote])
    }
  }

  const schema = path.join(__dirname, '..', '..', 'db', 'schema.sql')
  if (process.argv.includes('--schema')) {
    const [t] = await conn.query("SELECT table_name AS n, table_type AS t FROM information_schema.tables WHERE table_schema = DATABASE()")
    await conn.query('SET FOREIGN_KEY_CHECKS=0')
    for (const { n, t: tipo } of t) await conn.query(`DROP ${tipo === 'VIEW' ? 'VIEW' : 'TABLE'} IF EXISTS \`${n}\``)
    await conn.query('SET FOREIGN_KEY_CHECKS=1')
    await conn.query(fs.readFileSync(schema, 'utf8'))
  }

  await conn.query('SET FOREIGN_KEY_CHECKS=0')
  for (const t of ['tr_transferencias', 'tr_bill_payment_allocations', 'tr_bill_instances', 'tr_bill_templates', 'tr_avisos', 'tr_email_messages',
    'tr_movimientos', 'tr_files', 'tr_cat_rules', 'tr_planned_expenses', 'tr_income_plan', 'tr_tasas_cambio', 'tr_tarjeta_config', 'tr_banco_cuenta',
    'tr_cuentas', 'tr_categorias', 'tr_amazon_items', 'tr_amazon_orders', 'tr_file_links']) await conn.query(`TRUNCATE ${t}`)
  await conn.query('SET FOREIGN_KEY_CHECKS=1')

  await ins('tr_categorias', ['id', 'nombre', 'parent_id', 'color'], CATEGORIAS.map(([id, n, p]) => [id, n, p, COLORES[id] || COLORES[p] || '#6366f1']))
  const anclaBase = addDays(HOY, -75)
  await ins('tr_cuentas', ['id', 'nombre', 'numero_cuenta', 'banco_nombre', 'moneda', 'tipo', 'saldo_inicial', 'saldo_inicial_fecha'],
    CUENTAS.map(([id, n, num, b, m, t, s, a]) => [id, n, num, b, m, t, s, a ? iso(anclaBase) : null]))
  await ins('tr_banco_cuenta', ['banco', 'cuenta_id', 'vigente', 'desde', 'hasta'], TERMINALES)
  await ins('tr_tarjeta_config', ['cuenta_id', 'limite_rd', 'limite_us', 'dia_corte', 'dia_pago'],
    TARJETAS.map(t => [t.cuenta, t.limRd, t.limUs, t.corte, t.pago]))
  await ins('tr_tasas_cambio', ['mes', 'usd_dop', 'fuente'], meses.map((m, i) => [ym(m), Math.round((58.9 + i * 0.22 + rnd() * 0.3) * 100) / 100, 'api']))
  await ins('tr_cat_rules', ['pattern', 'categoria_id', 'enabled', 'prioridad'], [
    ['SUPERMERCADO NACIONAL', 5, 1, 10], ['JUMBO', 5, 1, 10], ['BRAVO', 5, 1, 5], ['PEDIDOSYA', 3, 1, 20], ['UBER EATS', 3, 1, 30],
    ['UBER TRIP', 2, 1, 20], ['FARMACIA', 6, 1, 5], ['ESTACION', 9, 1, 5], ['SHELL', 9, 1, 5], ['NETFLIX', 1642, 1, 5], ['SPOTIFY', 1642, 0, 5],
  ])

  // ── Movimientos ────────────────────────────────────────────────────────────
  let movId = 0; let fileId = 0
  const movs = []; const files = []; const avisos = []; const pares = []
  const mov = (fecha, concepto, monto, moneda, banco, cuenta, tipo, cat, file) => {
    movs.push([++movId, dmy(fecha), mdy(fecha), concepto, monto, moneda, banco, cuenta, tipo, cat, concepto.replace(/[0-9*./]+/g, ' ').replace(/\s+/g, ' ').trim(), 'pdf', file])
    return movId
  }
  const bancoFile = {}
  const nuevoArchivo = f => { files.push([++fileId, ...f]); return fileId }
  for (const [banco, cta] of [['Scotiabank', '10000001'], ['Banreservas', '20000002'], ['Banco Popular Dominicano', '30000003']]) {
    for (const m of meses) {
      if (banco === 'Banco Popular Dominicano' && ym(m) === ym(meses[MESES - 3])) continue // mes faltante a propósito
      const fin = ym(m) === ym(HOY) ? addDays(HOY, -4) : day(m.getFullYear(), m.getMonth(), 31)
      if (fin < m) continue
      const nombre = `${banco.toLowerCase().replace(/\s+/g, '-')}-${ym(m)}.pdf`
      bancoFile[`${banco}|${ym(m)}`] = nuevoArchivo([nombre, nombre, 'estado', 'application/pdf', banco, cta, 'DOP', 'pdf', iso(m), iso(fin), iso(fin), ym(m), 0, null, null, null, null, null])
    }
  }
  const limiteBanco = addDays(HOY, -4)
  const enBanco = (f, concepto, monto, banco, tipo, cat) => {
    if (f > limiteBanco) return null
    const cta = CUENTAS.find(c => c[3] === banco && c[5] === 'banco')[2]
    return mov(f, concepto, monto, 'DOP', banco, cta, tipo, cat, bancoFile[`${banco}|${ym(f)}`] || null)
  }

  const balances = {}
  // Un mes de más: el ciclo abierto de cada tarjeta, que solo existe como avisos.
  for (const m of [...meses, new Date(HOY.getFullYear(), HOY.getMonth() + 1, 1)]) {
    const y = m.getFullYear(); const mm = m.getMonth()
    const estacional = mm === 11 ? 1.28 : mm === 7 ? 1.12 : 1

    for (const t of TARJETAS) {
      const corte = day(y, mm, t.corte)
      const desde = addDays(day(y, mm - 1, t.corte), 1)
      const cerrado = corte <= HOY
      const terminal = t.terminal(m)
      let dop = 0; let usd = 0
      const lineas = []
      for (const [concepto, cat, a, b, n, moneda] of CONSUMOS) {
        const veces = moneda === 'USD' && n === 1 ? (t.cuenta === 4 ? 1 : 0) : Math.round(n * t.peso * between(0.7, 1.35) * estacional)
        for (let k = 0; k < veces; k++) {
          const f = addDays(desde, Math.floor(rnd() * 30))
          if (f > corte || f > HOY) continue
          const monto = -(a === b ? a : money(a, b))
          lineas.push([f, concepto, monto, moneda, cat])
        }
      }
      if (cerrado) {
        for (const l of lineas) { if (l[3] === 'USD') usd -= l[2]; else dop -= l[2] }
        dop = Math.round(dop * 100) / 100; usd = Math.round(usd * 100) / 100
        const vence = t.pago > t.corte ? day(y, mm, t.pago) : day(y, mm + 1, t.pago)
        const nombre = `estado-${terminal.toLowerCase()}-${ym(m)}.pdf`
        const fid = nuevoArchivo([nombre, nombre, 'estado', 'application/pdf', terminal, CUENTAS.find(c => c[0] === t.cuenta)[2], 'DOP', 'pdf',
          iso(desde), iso(corte), iso(corte), ym(m), lineas.length, iso(vence), Math.round(dop * 0.05 * 100) / 100, Math.round(usd * 0.05 * 100) / 100, dop, usd])
        for (const l of lineas) {
          const id = mov(l[0], l[1], l[2], l[3], terminal, terminal.split('-')[1], 'gasto', l[4], fid)
          if (rnd() < 0.12 && l[0] > addDays(HOY, -70)) {
            const divergente = rnd() < 0.18
            const montoAviso = divergente ? Math.round(l[2] * between(0.82, 0.96) * 100) / 100 : l[2]
            avisos.push([dmy(l[0]), mdy(l[0]), l[1], montoAviso, l[3], 'Scotiabank', terminal.split('-')[1], terminal, t.cuenta, l[4],
              divergente ? 'divergente' : 'conciliado', id, l[2], Math.round((l[2] - montoAviso) * 100) / 100, iso(corte) + ' 09:00:00'])
          }
        }
        ;(balances[t.cuenta] ||= []).push({ m, dop, usd, vence, fid, terminal, minimo: Math.round(dop * 0.05 * 100) / 100, minimoUsd: Math.round(usd * 0.05 * 100) / 100 })
        // Pago de la tarjeta: sale del banco y entra a la tarjeta
        const pagoEl = addDays(vence, -2)
        if (pagoEl <= limiteBanco) {
          const origen = enBanco(pagoEl, `PAGO TARJETA ${terminal.split('-')[1]}`, -dop, 'Banreservas', 'transferencia', 1416)
          const destino = mov(pagoEl, 'PAGO RECIBIDO GRACIAS', dop, 'DOP', terminal, terminal.split('-')[1], 'transferencia', 1416, null)
          if (origen) pares.push([origen, destino, 'pago-tarjeta'])
          balances[t.cuenta].at(-1).pagoMov = origen
        }
      } else {
        for (const l of lineas) {
          avisos.push([dmy(l[0]), mdy(l[0]), l[1], l[2], l[3], t.cuenta === 6 ? 'Popular' : 'Scotiabank', terminal.split('-')[1], terminal, t.cuenta, l[4], 'pendiente', null, null, null, null])
        }
      }
    }
    if (m > HOY) continue
    // Transferencia entre cuentas propias y gastos de banco
    const f1 = day(y, mm, 16)
    const a = enBanco(f1, 'TRANSFERENCIA A SCOTIABANK', -42000, 'Banreservas', 'transferencia', 12)
    const b = enBanco(f1, 'TRANSFERENCIA RECIBIDA BANRESERVAS', 42000, 'Scotiabank', 'transferencia', 12)
    if (a && b) pares.push([a, b, 'interna'])
    enBanco(day(y, mm, 17), 'IMPUESTO 0.15% TRANSFERENCIA', -63, 'Banreservas', 'gasto', 947)
    enBanco(day(y, mm, 20), 'TRANSFERENCIA A TERCEROS J PEREZ', -money(3000, 9000), 'Scotiabank', 'gasto', 15)
    enBanco(day(y, mm, 12), 'RETIRO CAJERO AUTOMATICO', -pick([2000, 4000, 5000]), 'Scotiabank', 'gasto', 365)
    if (rnd() < 0.7) enBanco(day(y, mm, 24), 'DEPOSITO CLIENTE CONSULTORIA', money(18000, 52000), 'Scotiabank', 'ingreso', 366)
    enBanco(day(y, mm, 9), 'COMISION MANEJO DE CUENTA', -175, 'Banco Popular Dominicano', 'gasto', 906)
    enBanco(day(y, mm, 14), 'VENTA PUNTO DE VENTA', money(6000, 14000), 'Banco Popular Dominicano', 'ingreso', null)
  }
  // Un cargo raro, para la revisión de sospechosos
  mov(addDays(HOY, -52), 'ELECTRONICA PLAZA LAMA', -84900, 'DOP', 'VISA-2001', '2001', 'gasto', 1417, null)

  // ── Facturas recurrentes ───────────────────────────────────────────────────
  await ins('tr_bill_templates', ['id', 'name', 'vendor_name', 'category_id', 'currency_code', 'default_amount', 'is_variable_amount', 'recurrence_frequency',
    'recurrence_interval', 'due_day_of_month', 'start_date', 'autopay_enabled', 'tipo', 'provider_account_number', 'auto_create_next_bill'], [
    ...FACTURAS.map(f => [f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[0] === 10 ? 'yearly' : 'monthly', f[0] === 10 ? 12 : 1, f[7], iso(meses[0]), f[8], f[9], null, 1]),
    ...TARJETAS.map(t => { const c = CUENTAS.find(x => x[0] === t.cuenta); return [FACTURA_TARJETA[t.cuenta], c[1], c[3], 1416, 'DOP', 0, 1, 'monthly', 1, t.pago, iso(meses[0]), 0, 'gasto', c[2], 0] }),
  ])
  let instId = 0
  const inst = []; const alloc = []
  const nuevaInst = (tpl, periodo, vence, total, usd, min, minUsd, estado, nombre, prov, pagada) => {
    inst.push([++instId, tpl, periodo, vence, total, total, usd, min, minUsd, estado, nombre, prov, pagada])
    return instId
  }
  // Períodos no mensuales del contrato
  nuevaInst(1, 'deposito-1', iso(addDays(meses[0], 1)), 48500, null, null, null, 'paid', 'Alquiler', 'Inmobiliaria Demo', iso(meses[0]))
  nuevaInst(1, 'adelanto', iso(addDays(meses[0], 1)), 48500, null, null, null, 'paid', 'Alquiler', 'Inmobiliaria Demo', iso(meses[0]))
  for (const m of meses) {
    for (const [id, nombre, prov, cat, , monto, variable, dia, , tipo, banco] of FACTURAS) {
      if (id === 10 && m.getMonth() !== (HOY.getMonth() + 1) % 12) continue
      const vence = day(m.getFullYear(), m.getMonth(), dia)
      const total = variable ? money(monto * 0.8, monto * 1.3) : monto
      const pagoEl = addDays(vence, tipo === 'ingreso' ? 0 : Math.floor(between(-2, 2)))
      const moroso = id === 7 && ym(m) === ym(HOY)
      const pagado = pagoEl <= limiteBanco && !moroso
      const iid = nuevaInst(id, ym(m), iso(vence), total, null, null, null, 'pending', nombre, prov, null)
      if (pagado) {
        const mid = enBanco(pagoEl, `${tipo === 'ingreso' ? 'NOMINA ' : 'PAGO '}${prov.toUpperCase()}`, tipo === 'ingreso' ? total : -total, banco, tipo === 'ingreso' ? 'nomina' : 'gasto', cat)
        if (mid) alloc.push([mid, iid, total])
      }
    }
  }
  for (const t of TARJETAS) {
    for (const b of balances[t.cuenta] || []) {
      const c = CUENTAS.find(x => x[0] === t.cuenta)
      const iid = nuevaInst(FACTURA_TARJETA[t.cuenta], ym(b.m), iso(b.vence), b.dop, b.usd || null, b.minimo, b.minimoUsd || null, b.vence < addDays(HOY, -20) ? 'paid' : 'pending', c[1], c[3], b.vence < addDays(HOY, -20) ? iso(b.vence) : null)
      files[b.fid - 1].push(iid)
      if (b.pagoMov) alloc.push([b.pagoMov, iid, b.dop])
    }
  }

  await conn.query('SET FOREIGN_KEY_CHECKS=0')
  await ins('tr_files', ['id', 'file_name', 'original_file_name', 'file_type', 'mime_type', 'banco', 'cuenta', 'moneda', 'tipo_fuente', 'fecha_desde', 'fecha_hasta', 'fecha_corte', 'mes_estado', 'tx_count', 'fecha_limite_pago', 'pago_minimo_dop', 'pago_minimo_usd', 'balance_corte_dop', 'balance_corte_usd', 'bill_instance_id'], files.map(f => (f.length === 20 ? f : [...f, null])))
  await ins('tr_movimientos', ['id', 'fecha', 'fecha_us', 'concepto', 'monto', 'moneda', 'banco', 'tarjeta_cuenta', 'tipo', 'categoria_id', 'concepto_norm', 'origen', 'file_id'], movs)
  await conn.query("UPDATE tr_files f SET tx_count = (SELECT COUNT(*) FROM tr_movimientos m WHERE m.file_id = f.id)")
  await ins('tr_transferencias', ['mov_origen_id', 'mov_destino_id', 'tipo'], pares)
  await ins('tr_bill_instances', ['id', 'bill_template_id', 'period_label', 'due_date', 'original_amount', 'total_amount', 'total_amount_usd', 'minimum_due_amount', 'minimum_due_amount_usd', 'status', 'name_snapshot', 'vendor_name_snapshot', 'paid_at'], inst)
  await ins('tr_bill_payment_allocations', ['movimiento_id', 'bill_instance_id', 'allocated_amount'], alloc)

  await conn.query('SET FOREIGN_KEY_CHECKS=1')

  // Dos autorizaciones que nunca liquidaron
  for (const dias of [52, 61]) {
    const f = addDays(HOY, -dias)
    avisos.push([dmy(f), mdy(f), 'HOTEL RESERVA PREAUTORIZACION', -money(4000, 9000), 'DOP', 'Scotiabank', '2001', 'VISA-2001', 5, null, 'sin_liquidar', null, null, null, null])
  }
  await ins('tr_avisos', ['fecha', 'fecha_us', 'concepto', 'monto', 'moneda', 'banco', 'tarjeta_cuenta', 'terminal', 'cuenta_id', 'categoria_id', 'estado', 'movimiento_id', 'monto_liquidado', 'delta', 'conciliado_at'], avisos)

  const correos = []
  for (let i = 0; i < 60; i++) {
    const t = new Date(Date.now() - (i * 9 + 3) * 3600e3)
    const saltado = i % 13 === 5
    const sql = t.toISOString().slice(0, 19).replace('T', ' ')
    correos.push(['n8n', 'demo@example.com', 'INBOX', `<demo-${i}@example.com>`, 'alertas@banco.example', saltado ? 'Novedades de su banco' : 'Notificación de consumo', sql, saltado ? null : 'scotiabank-consumo', saltado ? 'skipped' : 'parsed', saltado ? 'Ningún template reconoció el correo' : null, sql, 'transaction'])
  }
  await ins('tr_email_messages', ['source', 'account', 'folder', 'message_id', 'from_addr', 'subject', 'received_at', 'template_id', 'status', 'error', 'processed_at', 'kind'], correos)

  // ── Presupuesto y Amazon ───────────────────────────────────────────────────
  await ins('tr_planned_expenses', ['categoria_id', 'month', 'amount'], [[5, 'default', 32000], [3, 'default', 12000], [4, 'default', 14000], [9, 'default', 13000], [2, 'default', 5000], [6, 'default', 6000], [1417, 'default', 10000], [5, ym(HOY), 38000]])
  await ins('tr_income_plan', ['source', 'month', 'amount', 'currency'], [['Salario', 'default', 197000, 'DOP'], ['Consultoría', 'default', 30000, 'DOP']])
  // Un pedido por cada cargo de Amazon (dos o tres días antes, sus artículos suman el cargo),
  // menos el primero, que queda sin pedido, y uno que nunca se cobró.
  const deAmazon = movs.filter(m => m[3].startsWith('AMAZON')).slice(1, 13).map(m => ({ fecha: deDmy(m[1]), total: -m[4] }))
  const pedidos = [...deAmazon, { fecha: HOY, total: 42.5 }]
  await ins('tr_amazon_orders', ['id', 'order_id', 'order_date', 'total_amount', 'currency', 'status'], pedidos.map((o, i) => [i + 1, `111-000000${i}-000000${i}`, iso(addDays(o.fecha, -2 - (i % 2))), o.total, 'USD', 'Closed']))
  await ins('tr_amazon_items', ['amazon_order_id', 'product_name', 'quantity', 'unit_price', 'item_total', 'ship_date'], pedidos.flatMap((o, i) => {
    const primero = i % 3 ? o.total : Math.round(o.total * 60) / 100
    return [primero, o.total - primero].filter(p => p > 0.005).map(p => [i + 1, pick(['Cable USB-C 2 m', 'Filtros de agua', 'Libro de cocina', 'Bombillas LED', 'Organizador de cables', 'Termo de acero']), 1, p.toFixed(2), p.toFixed(2), iso(addDays(o.fecha, -1))])
  }))

  const [[r]] = await conn.query('SELECT (SELECT COUNT(*) FROM tr_movimientos) movimientos, (SELECT COUNT(*) FROM tr_avisos) avisos, (SELECT COUNT(*) FROM tr_files) estados, (SELECT COUNT(*) FROM tr_bill_instances) facturas')
  console.log('[seed] Listo:', r)
  await conn.end()
}

main().catch(e => { console.error('[seed] Error:', e.message); process.exit(1) })
