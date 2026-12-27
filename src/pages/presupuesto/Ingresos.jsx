import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus, X } from 'lucide-react'
import { api } from '@/lib/api'
import { mesLargo, money, moneyShort } from '@/lib/format'
import { useAction } from '@/lib/queries'
import Button from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/Field'
import { Section } from '@/components/ui/Page'
import Monto from './Monto'

/** Lo que se espera que entre contra lo que ya entró. */
export default function Ingresos({ d, soloMes }) {
  const { fuentes, esperado, recibido } = d.ingresos
  const guardar = useAction(v => api('/presupuesto/ingresos', { method: 'PUT', body: { mes: d.mes, solo_mes: soloMes, ...v } }), { ok: (_, v) => (v.monto ? 'Guardado' : `Quitaste ${v.nombre}`) })
  const falta = esperado - recibido
  const titulo = !esperado ? 'Ingresos esperados' : d.futuro ? `Esperas ${money(esperado)} de ingresos` : falta > 0.5 ? `Entraron ${money(recibido)}; ${d.parcial ? 'faltan' : 'faltaron'} ${money(falta)}` : `Entraron ${money(recibido)}, ${falta < -0.5 ? `${money(-falta)} más de lo que esperabas` : 'lo que esperabas'}`
  return (
    <Section title={titulo}>
      <ul className="max-w-2xl">
        {fuentes.map(x => (
          <li key={x.id} className="flex items-center gap-3 border-b border-rule py-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate">{x.nombre}</span>
              {(x.solo_mes || x.moneda !== 'DOP') && <span className="block text-sm text-ink-3">{[x.moneda !== 'DOP' && x.monto_dop && money(x.monto_dop), x.solo_mes && `solo ${mesLargo(d.mes)}`].filter(Boolean).join(', ')}</span>}
            </span>
            <Monto className="w-36" prefijo={x.moneda === 'USD' ? 'US$' : 'RD$'} value={x.monto} aria-label={`Ingreso esperado de ${x.nombre}`} onSave={monto => guardar.mutateAsync({ nombre: x.nombre, moneda: x.moneda, monto })} />
            <Button size="sm" variant="ghost" icon={X} aria-label={`Quitar ${x.nombre}`} onClick={() => guardar.mutate({ nombre: x.nombre, moneda: x.moneda, monto: null })} />
          </li>
        ))}
        <li><Nuevo onGuardar={(v, listo) => guardar.mutate(v, { onSuccess: listo })} guardando={guardar.isPending} hay={fuentes.length > 0} /></li>
      </ul>
      {!d.futuro && recibido > 0 && <p className="mt-3 text-sm"><Link className="link" to={`/analisis?mes=${d.mes}`}>Ver de dónde entró {moneyShort(recibido)}</Link></p>}
    </Section>
  )
}

function Nuevo({ onGuardar, guardando, hay }) {
  const [abierto, setAbierto] = useState(false)
  const [v, setV] = useState({ nombre: '', monto: '', moneda: 'DOP' })
  const poner = k => e => setV(x => ({ ...x, [k]: e.target.value }))
  const monto = Number(v.monto.replace(/,/g, ''))
  const listo = v.nombre.trim() && monto > 0
  const cerrar = () => { setAbierto(false); setV({ nombre: '', monto: '', moneda: 'DOP' }) }
  if (!abierto) {
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
        <Button size="sm" icon={Plus} onClick={() => setAbierto(true)}>Agregar ingreso</Button>
        {!hay && <span className="text-sm text-ink-3">Salario, alquileres, un cliente fijo: lo que cuentas con recibir.</span>}
      </div>
    )
  }
  return (
    <form className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_6rem_9rem_auto_auto]" onSubmit={e => { e.preventDefault(); if (listo) onGuardar({ nombre: v.nombre.trim(), monto, moneda: v.moneda }, cerrar) }}>
      <Input size="sm" autoFocus required maxLength={100} placeholder="De quién o de qué" aria-label="De quién o de qué" value={v.nombre} onChange={poner('nombre')} className="max-sm:col-span-2" />
      <Select size="sm" aria-label="Moneda" className="max-sm:order-2 max-sm:w-24" options={[{ value: 'DOP', label: 'RD$' }, { value: 'USD', label: 'US$' }]} value={v.moneda} onChange={poner('moneda')} />
      <Input size="sm" inputMode="decimal" placeholder="Monto al mes" aria-label="Monto al mes" value={v.monto} onChange={poner('monto')} className="num text-right" />
      <span className="flex gap-2 max-sm:order-3 max-sm:col-span-2">
        <Button size="sm" type="submit" variant="primary" disabled={!listo} loading={guardando}>Agregar</Button>
        <Button size="sm" onClick={cerrar}>Cancelar</Button>
      </span>
    </form>
  )
}
