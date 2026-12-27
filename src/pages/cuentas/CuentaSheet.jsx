import { useState } from 'react'
import { api } from '@/lib/api'
import { useAccounts, useAction } from '@/lib/queries'
import Button from '@/components/ui/Button'
import { Sheet } from '@/components/ui/Dialog'
import { Field, Input, Segmented, Select } from '@/components/ui/Field'

/** Crear (sin `cuenta`) o editar una cuenta o tarjeta. */
export default function CuentaSheet({ cuenta, tipo: tipoInicial = 'banco', onClose, onCreated }) {
  const { cuentas } = useAccounts()
  const [v, setV] = useState({
    tipo: cuenta?.tipo || tipoInicial, nombre: cuenta?.nombre || '', banco_nombre: cuenta?.banco_nombre || '', numero_cuenta: cuenta?.numero_cuenta || '',
    moneda: cuenta?.moneda || 'DOP', parent_id: cuenta?.parent_id || '', terminal: '',
  })
  const poner = k => e => setV(x => ({ ...x, [k]: e.target.value }))
  const esTarjeta = v.tipo === 'tarjeta'
  const guardar = useAction(() => {
    const { terminal, ...datos } = v
    const body = { ...datos, parent_id: v.parent_id ? Number(v.parent_id) : null }
    return cuenta ? api(`/cuentas/${cuenta.id}`, { method: 'PUT', body }) : api('/cuentas', { body: { ...body, terminal: terminal || undefined } })
  }, { ok: cuenta ? 'Cuenta guardada' : `${v.nombre} agregada`, onSuccess: d => { onClose(); onCreated?.(d.id) } })

  const bancos = [...new Set(cuentas.map(c => c.banco_nombre).filter(Boolean))]
  const grupos = cuentas.filter(c => c.id !== cuenta?.id && (c.hijas > 0 || c.id === cuenta?.parent_id))
  const listo = v.nombre.trim() && (cuenta || !esTarjeta || /\d{4}/.test(v.terminal))
  return (
    <Sheet open onClose={onClose} title={cuenta ? `Editar ${cuenta.nombre}` : esTarjeta ? 'Agregar tarjeta' : 'Agregar cuenta'}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="cuenta" disabled={!listo} loading={guardar.isPending}>{cuenta ? 'Guardar' : 'Agregar'}</Button></>}>
      <form id="cuenta" className="flex flex-col gap-5" onSubmit={e => { e.preventDefault(); if (listo) guardar.mutate() }}>
        <Segmented label="Tipo" value={v.tipo} onChange={tipo => setV(x => ({ ...x, tipo }))} options={[{ value: 'banco', label: 'Cuenta de banco' }, { value: 'tarjeta', label: 'Tarjeta de crédito' }]} />
        <Field label="Nombre" hint="Como quieres verla en la app."><Input value={v.nombre} onChange={poner('nombre')} maxLength={100} autoFocus /></Field>
        <Field label="Banco" optional><Input value={v.banco_nombre} onChange={poner('banco_nombre')} list="bancos" maxLength={100} /></Field>
        <datalist id="bancos">{bancos.map(b => <option key={b} value={b} />)}</datalist>
        <Field label="Número de cuenta" optional hint="Completo, como sale en el estado. Con él se reconocen los estados que llegan."><Input value={v.numero_cuenta} onChange={poner('numero_cuenta')} maxLength={50} className="num" autoComplete="off" /></Field>
        {!cuenta && esTarjeta && <Field label="Tarjeta" hint="La marca y los últimos 4 dígitos, como VISA-1234."><Input value={v.terminal} onChange={e => setV(x => ({ ...x, terminal: e.target.value.toUpperCase() }))} maxLength={100} autoComplete="off" /></Field>}
        {!esTarjeta && <Field label="Moneda"><Select value={v.moneda} onChange={poner('moneda')} options={[{ value: 'DOP', label: 'Pesos (RD$)' }, { value: 'USD', label: 'Dólares (US$)' }]} /></Field>}
        {grupos.length > 0 && <Field label="Grupo" optional><Select value={v.parent_id} onChange={poner('parent_id')} options={[{ value: '', label: 'Ninguno' }, ...grupos.map(g => ({ value: g.id, label: g.nombre }))]} /></Field>}
      </form>
    </Sheet>
  )
}
