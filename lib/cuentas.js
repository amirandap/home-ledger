'use strict'
/**
 * Cuentas y terminales: la única lectura válida de `banco` / `cuenta`.
 *
 * `movimientos.banco` y `files.banco` guardan el TERMINAL de la tarjeta
 * ('AMEX-1234'), no la cuenta. Al renovar la tarjeta el terminal cambia y la
 * cuenta sigue siendo la misma: `banco_cuenta` (terminal → cuenta_id) los une.
 *
 * Las fuentes externas tampoco usan ese vocabulario:
 *   mail-to-data /pipeline           banco:'Scotiabank'  cuenta:'0000000012345'
 *   mail-to-data /email-transaction  banco:'Scotiabank'  tarjeta_cuenta:'1234'
 *
 * El nombre del banco NO es confiable (llegan avisos con el banco equivocado),
 * por eso el número y los últimos 4 dígitos mandan y el nombre va al final.
 */
const db = require('../db')

const TTL_MS = 60_000
let cache = null
let cacheEn = 0

/** Llamar siempre que se modifique `banco_cuenta` o `cuentas`. */
function invalidarCuentas() { cache = null }

async function terminales() {
  if (cache && Date.now() - cacheEn < TTL_MS) return cache
  cache = await db.query(`
    SELECT bc.banco AS terminal, bc.vigente, bc.desde, bc.hasta,
           c.id AS cuenta_id, c.nombre AS cuenta_nombre, c.numero_cuenta, c.banco_nombre, c.tipo AS cuenta_tipo
      FROM tr_banco_cuenta bc JOIN tr_cuentas c ON c.id = bc.cuenta_id
     ORDER BY bc.banco`)
  cacheEn = Date.now()
  return cache
}

/** Últimos 4 dígitos, o '' si no hay al menos 4. */
function ultimos4(v) {
  const d = String(v ?? '').replace(/\D/g, '')
  return d.length >= 4 ? d.slice(-4) : ''
}

/** 'Banco Popular Dominicano' ≈ 'Popular'. */
function normalizarBanco(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(banco|dominicano|s\.?a\.?)\b/g, '').replace(/[^a-z0-9]/g, '')
}

/** Solo rechaza cuando los dos nombres se conocen y no se parecen. */
function bancoCompatible(a, b) {
  const x = normalizarBanco(a)
  const y = normalizarBanco(b)
  if (!x || !y || /\d{3,}/.test(y)) return true // un terminal ('visa1234') no es un nombre de banco
  return x.includes(y) || y.includes(x)
}

/** ¿Dos números de cuenta o tarjeta pueden ser el mismo? Tolera '4321' vs '9600004321'. */
function mismaCuenta(a, b) {
  const sa = String(a ?? '').replace(/\D/g, '')
  const sb = String(b ?? '').replace(/\D/g, '')
  if (!sa || !sb) return !sa && !sb
  if (sa === sb) return true
  const [corto, largo] = sa.length <= sb.length ? [sa, sb] : [sb, sa]
  return corto.length >= 4 && largo.endsWith(corto)
}

/**
 * Traduce lo que mande la fuente a la cuenta y el terminal canónicos.
 *
 * Orden: número de cuenta exacto → `banco` ya es un terminal ('VISA-1234') →
 * últimos 4 dígitos, del terminal o del número de cuenta (el nombre del banco
 * desempata) → `banco` es el nombre de banco que una cuenta usa como terminal →
 * nombre de la cuenta. Con `fechaCorte` elige el terminal vigente en esa época,
 * no el de hoy.
 *
 * @returns {Promise<{terminal, cuentaId, numeroCuenta, cuentaNombre, bancoNombre, via}>}
 */
async function resolverCuenta({ banco, cuenta, tarjetaCuenta, fechaCorte } = {}) {
  const nada = { terminal: null, cuentaId: null, numeroCuenta: null, cuentaNombre: null, bancoNombre: null, via: 'sin-match' }
  const filas = await terminales()
  if (!filas.length) return nada

  const numeros = [cuenta, tarjetaCuenta].filter(Boolean).map(String)
  const deCuenta = id => filas.filter(f => f.cuenta_id === id)
  let grupo = null
  let via = null
  let terminal = null

  for (const v of numeros) {
    const hit = filas.filter(f => f.numero_cuenta && f.numero_cuenta === v)
    if (hit.length) { grupo = hit; via = 'numero-cuenta'; break }
  }

  // Sin dígitos no es una tarjeta sino el nombre de un banco: va más abajo, o
  // la cuenta de ahorro que lo usa como terminal se quedaría con sus tarjetas.
  const exacto = banco && filas.find(f => f.terminal === banco)
  if (!grupo && exacto && ultimos4(banco)) { grupo = deCuenta(exacto.cuenta_id); via = 'terminal'; terminal = banco }

  if (!grupo) {
    for (const v of numeros) {
      const u4 = ultimos4(v)
      if (!u4) continue
      let hit = filas.filter(f => ultimos4(f.terminal) === u4)
      if (!hit.length) hit = filas.filter(f => ultimos4(f.numero_cuenta) === u4)
      let modo = 'last4'
      if (new Set(hit.map(f => f.cuenta_id)).size > 1 && banco) { hit = hit.filter(f => bancoCompatible(banco, f.banco_nombre)); modo = 'last4+banco' }
      if (new Set(hit.map(f => f.cuenta_id)).size === 1) {
        grupo = deCuenta(hit[0].cuenta_id); via = modo
        if (hit.length === 1 && ultimos4(hit[0].terminal) === u4) terminal = hit[0].terminal
        break
      }
    }
  }

  // Con un número que nadie reconoce, el nombre del banco solo alcanza si ese
  // banco tiene una única cuenta: si no, puede ser una tarjeta todavía sin asignar.
  if (!grupo && exacto) {
    const otras = filas.some(f => f.cuenta_id !== exacto.cuenta_id && f.banco_nombre && bancoCompatible(banco, f.banco_nombre))
    if (!numeros.some(ultimos4) || !otras) { grupo = deCuenta(exacto.cuenta_id); via = 'terminal'; terminal = banco }
  }

  if (!grupo && banco) {
    const hit = filas.find(f => f.cuenta_nombre === banco)
    if (hit) { grupo = deCuenta(hit.cuenta_id); via = 'nombre-cuenta' }
  }

  if (!grupo || !grupo.length) return nada

  if (!terminal) {
    const mes = fechaCorte ? String(fechaCorte).slice(0, 7) : null
    const deEpoca = mes && grupo.find(f => (f.desde || f.hasta) && (!f.desde || mes >= f.desde) && (!f.hasta || mes <= f.hasta))
    terminal = (deEpoca || grupo.find(f => f.vigente === 1) || grupo[0]).terminal
  }
  const base = grupo[0]
  return {
    terminal, via,
    cuentaId: base.cuenta_id,
    numeroCuenta: base.numero_cuenta || null,
    cuentaNombre: base.cuenta_nombre || null,
    bancoNombre: base.banco_nombre || null,
  }
}

/** Todos los terminales de una cuenta, vigentes e históricos. */
async function terminalesDeCuenta(cuentaId) {
  return (await terminales()).filter(t => t.cuenta_id === Number(cuentaId)).map(t => t.terminal)
}

/**
 * Terminales que cubre un filtro de cuenta. Acepta un terminal ('MC-1234') o el
 * nombre de una cuenta. Si no reconoce el valor devuelve `[valor]`, así un
 * terminal sin mapear se filtra a sí mismo y nunca amplía ni vacía el resultado.
 */
async function expandirFiltro(valor) {
  if (!valor) return []
  const filas = await terminales()
  const hit = filas.find(f => f.terminal === valor) || filas.find(f => f.cuenta_nombre === valor)
  return hit ? filas.filter(f => f.cuenta_id === hit.cuenta_id).map(f => f.terminal) : [valor]
}

/** Une movimientos (alias `m`) con su cuenta. Usar con SQL_CUENTA para agrupar. */
const JOIN_CUENTA = `
  LEFT JOIN tr_banco_cuenta bc ON bc.banco = m.banco
  LEFT JOIN tr_cuentas cta ON cta.id = bc.cuenta_id`
const SQL_CUENTA = 'COALESCE(cta.nombre, m.banco)'

module.exports = {
  terminales, invalidarCuentas, resolverCuenta, terminalesDeCuenta, expandirFiltro,
  ultimos4, bancoCompatible, mismaCuenta, JOIN_CUENTA, SQL_CUENTA,
}
