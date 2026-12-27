'use strict'
const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const auth = require('../middleware/auth')

const HORA = 3600_000
beforeEach(() => {
  Object.assign(process.env, { APP_USERNAME: 'demo', APP_PASSWORD: 'clave-demo', APP_SESSION_SECRET: 'secreto-de-prueba', NODE_ENV: 'production' })
  delete process.env.APP_SESSION_TTL_H
})
const pasar = cookie => {
  let status = 200
  auth.requerirSesion({ headers: { cookie } }, { status: s => { status = s; return { json() {} } } }, () => {})
  return status
}

test('un token firmado vale hasta que vence', () => {
  const t = auth.crearToken()
  assert.equal(auth.tokenValido(t), true)
  assert.equal(auth.tokenValido(t, Date.now() + 23 * HORA), true)
  assert.equal(auth.tokenValido(t, Date.now() + 25 * HORA), false)
})

test('alargar el vencimiento o tocar la firma lo invalida', () => {
  const t = auth.crearToken()
  const [vence, azar, firma] = t.split('.')
  for (const malo of [`${Number(vence) + HORA}.${azar}.${firma}`, `${vence}.${azar}.${firma.slice(0, -4)}AAAA`, `${vence}.${azar}.`, `${vence}.${azar}`, '', null, 'x', '.']) assert.equal(auth.tokenValido(malo), false, String(malo))
})

test('cambiar la contraseña o el secreto cierra las sesiones abiertas', () => {
  const t = auth.crearToken()
  process.env.APP_PASSWORD = 'otra'
  assert.equal(auth.tokenValido(t), false)
  process.env.APP_PASSWORD = 'clave-demo'
  process.env.APP_SESSION_SECRET = 'otro'
  assert.equal(auth.tokenValido(t), false)
})

test('salir revoca ese token y no los demás', () => {
  const [a, b] = [auth.crearToken(), auth.crearToken()]
  auth.revocar(a)
  assert.deepEqual([auth.tokenValido(a), auth.tokenValido(b)], [false, true])
})

test('sin sesión 401; sin credenciales en el servidor queda cerrada', () => {
  const cookie = `otra=1; session=${auth.crearToken()}`
  assert.deepEqual([pasar(cookie), pasar('session=x'), pasar(undefined)], [200, 401, 401])
  delete process.env.APP_PASSWORD
  assert.equal(pasar(cookie), 503)
  process.env.NODE_ENV = 'development'
  assert.equal(pasar(undefined), 200)
})

test('cinco fallos bloquean esa IP quince minutos', () => {
  const t0 = Date.now()
  for (let i = 0; i < 4; i++) auth.anotarFallo('10.0.0.1', t0)
  assert.equal(auth.minutosBloqueado('10.0.0.1', t0), 0)
  auth.anotarFallo('10.0.0.1', t0)
  assert.equal(auth.minutosBloqueado('10.0.0.1', t0), 15)
  assert.equal(auth.minutosBloqueado('10.0.0.2', t0), 0)
  assert.equal(auth.minutosBloqueado('10.0.0.1', t0 + 16 * 60_000), 0)
  for (let i = 0; i < 5; i++) auth.anotarFallo('10.0.0.1', t0)
  auth.olvidarFallos('10.0.0.1')
  assert.equal(auth.minutosBloqueado('10.0.0.1', t0), 0)
})
