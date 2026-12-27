import { useState } from 'react'
import { api } from '@/lib/api'
import { FRESCO, useAction, useApi } from '@/lib/queries'
import Button from '@/components/ui/Button'
import Combobox from '@/components/ui/Combobox'
import { Sheet } from '@/components/ui/Dialog'
import { Async } from '@/components/ui/Feedback'
import { Field, Input } from '@/components/ui/Field'
import { escribirMonto, leerMonto } from './monto'

const FECHAS = ['desde', 'hasta', 'corte', 'vence']
const MONTOS = ['balance_dop', 'balance_usd', 'minimo_dop', 'minimo_usd']

/** Corregir los datos que el lector entendió mal. Solo manda lo que cambió. */
export default function EstadoSheet({ id, onClose }) {
  const q = useApi(`/estados/${id}`, undefined, FRESCO)
  if (!q.data) return <Sheet open onClose={onClose} title="Editar estado"><Async query={q} rows={6}>{() => null}</Async></Sheet>
  return <Formulario e={q.data} onClose={onClose} />
}

function Formulario({ e, onClose }) {
  const terminales = useApi('/cuentas/terminales').data?.terminales || []
  const cuentas = useApi('/cuentas').data?.cuentas || []
  const [v, setV] = useState({ terminal: e.cuenta_id ? e.terminal : null, ...Object.fromEntries(FECHAS.map(k => [k, e[k] || ''])), ...Object.fromEntries(MONTOS.map(k => [k, escribirMonto(e[k])])) })
  const poner = k => x => setV(p => ({ ...p, [k]: x.target.value }))
  const nombreDe = c => cuentas.find(x => x.id === c)?.nombre || ''
  const esTarjeta = v.terminal ? cuentas.find(c => c.id === terminales.find(t => t.terminal === v.terminal)?.cuenta_id)?.tipo === 'tarjeta' : e.es_tarjeta

  const cambios = {}
  if (v.terminal && v.terminal !== e.terminal) cambios.terminal = v.terminal
  for (const k of FECHAS) if ((v[k] || null) !== e[k]) cambios[k] = v[k] || null
  for (const k of MONTOS) if (leerMonto(v[k]) !== e[k]) cambios[k] = leerMonto(v[k])
  const mal = k => (Number.isNaN(leerMonto(v[k])) ? 'Escribe solo el número' : null)
  const errorPeriodo = v.desde && v.hasta && v.desde > v.hasta ? 'Termina antes de empezar' : null
  const errorVence = v.corte && v.vence && v.vence < v.corte ? 'Vence antes del corte' : null
  const listo = Object.keys(cambios).length > 0 && !MONTOS.some(mal) && !errorPeriodo && !errorVence
  const guardar = useAction(() => api(`/estados/${e.id}`, { method: 'PUT', body: cambios }), { ok: e.factura ? 'Guardado. Su factura en Pagos también cambió.' : 'Estado guardado', onSuccess: onClose })

  const entrada = (k, label, extra) => <Field key={k} label={label} {...extra}><Input value={v[k]} onChange={poner(k)} {...(FECHAS.includes(k) ? { type: 'date' } : { inputMode: 'decimal', className: 'num' })} /></Field>
  const campoCuenta = (
    <Field label="Cuenta" className="col-span-2" hint={v.terminal && v.terminal !== e.terminal && e.movimientos ? `Sus ${e.movimientos} movimientos se mudan con él.` : undefined}>
      <Combobox clearable={false} value={v.terminal} onChange={terminal => setV(p => ({ ...p, terminal }))} options={terminales.map(t => ({ value: t.terminal, label: nombreDe(t.cuenta_id), detail: t.terminal }))} placeholder={e.terminal && e.terminal !== 'Unknown' ? `${e.terminal}, sin asignar` : '¿De qué cuenta es?'} />
    </Field>
  )
  return (
    <Sheet open onClose={onClose} title="Corregir estado" description={e.nombre}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="estado" disabled={!listo} loading={guardar.isPending}>Guardar</Button></>}>
      <form id="estado" className="grid grid-cols-2 gap-x-4 gap-y-5" onSubmit={x => { x.preventDefault(); if (listo) guardar.mutate() }}>
        {!e.cuenta_id && campoCuenta}
        {esTarjeta && <>
          {entrada('balance_dop', 'Balance en RD$', { error: mal('balance_dop') })}{entrada('balance_usd', 'Balance en US$', { error: mal('balance_usd') })}
          {entrada('minimo_dop', 'Mínimo en RD$', { error: mal('minimo_dop') })}{entrada('minimo_usd', 'Mínimo en US$', { error: mal('minimo_usd') })}
        </>}
        {entrada('corte', 'Fecha de corte')}{esTarjeta ? entrada('vence', 'Vence', { error: errorVence }) : <span />}
        {entrada('desde', 'Desde')}{entrada('hasta', 'Hasta', { error: errorPeriodo })}
        {e.cuenta_id && campoCuenta}
      </form>
    </Sheet>
  )
}
