import { useState } from 'react'
import { CalendarCheck, CalendarX, Pencil, RotateCcw, Search, Trash2 } from 'lucide-react'
import { api } from '@/lib/api'
import { fechaLarga, mayuscula } from '@/lib/format'
import { useAction, useApi } from '@/lib/queries'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import FilterBreadcrumb from '@/components/FilterBreadcrumb'
import TransactionEditor from '@/components/TransactionEditor'
import Button from '@/components/ui/Button'
import { Sheet } from '@/components/ui/Dialog'
import { Async, useFeedback } from '@/components/ui/Feedback'
import { Field, Input, Textarea } from '@/components/ui/Field'
import { Menu } from '@/components/ui/Menu'
import { PageHeader, Section } from '@/components/ui/Page'
import { Dia, Estado, exacto, nombrePeriodo, razones, useMarcar, vence } from './comun'
import Documentos from './Documentos'

const CERRADAS = ['pagada', 'cancelada']

/** Un período: cuánto era, qué lo pagó y con qué se comprueba. */
export default function Factura({ id }) {
  const q = useApi(`/facturas/periodos/${id}`)
  const p = q.data
  return (
    <>
      <FilterBreadcrumb items={[{ label: 'Pagos', to: '/pagos' }, p && { label: p.nombre, to: `/pagos?tab=recurrentes&plantilla=${p.plantilla_id}` }, { label: p ? nombrePeriodo(p.periodo) : q.isError ? 'Factura' : '…' }]} />
      <Async query={q} rows={8}>{d => <Detalle key={d.id} p={d} />}</Async>
    </>
  )
}

function Detalle({ p }) {
  const { patch } = useUrlFilters()
  const { confirm, toast } = useFeedback()
  const [editar, setEditar] = useState(false)
  const marcar = useMarcar()
  const saltar = useAction(saltada => api(`/facturas/periodos/${p.id}/saltada`, { method: 'PUT', body: { saltada } }), {
    onSuccess: (_, saltada) => toast(saltada ? 'Este período quedó saltado' : 'Volvió a la agenda', saltada && { action: { label: 'Deshacer', run: () => saltar.mutate(false) } }),
  })
  const eliminar = useAction(() => api(`/facturas/periodos/${p.id}`, { method: 'DELETE' }), { ok: 'Período eliminado', onSuccess: () => patch({ factura: null, tab: 'recurrentes', plantilla: p.plantilla_id }, { replace: true }) })
  const pedirEliminar = async () => {
    if (await confirm({ title: `Eliminar ${nombrePeriodo(p.periodo)}`, body: p.pagos.length || p.documentos.length ? 'Se pierde qué movimiento la pagó. El movimiento y los archivos no se borran.' : 'Para un mes que no toca pagar, mejor sáltalo: así no vuelve a aparecer.', action: 'Eliminar', danger: true })) eliminar.mutate()
  }
  const cerrada = CERRADAS.includes(p.estado)
  const entra = p.sentido === 'entra'

  return (
    <>
      <PageHeader title={p.nombre} lead={[mayuscula(nombrePeriodo(p.periodo)), p.estado === 'pagada' && p.pagada_el ? `${entra ? 'cobrada' : 'pagada'} el ${fechaLarga(p.pagada_el)}` : p.estado !== 'cancelada' && vence(p)].filter(Boolean).join(' · ')}
        actions={<>
          {p.estado === 'cancelada' ? <Button icon={RotateCcw} loading={saltar.isPending} onClick={() => saltar.mutate(false)}>Volver a ponerla</Button>
            : p.estado !== 'pagada' ? <Button variant="primary" icon={CalendarCheck} loading={marcar.isPending} onClick={() => marcar.mutate({ id: p.id, pagada: true })}>Marcar {entra ? 'cobrada' : 'pagada'}</Button>
              : p.pagada_a_mano && !p.cubierta && <Button icon={RotateCcw} loading={marcar.isPending} onClick={() => marcar.mutate({ id: p.id, pagada: false })}>Marcar pendiente</Button>}
          <Button icon={Pencil} onClick={() => setEditar(true)}>Editar</Button>
          <Menu items={[
            !cerrada && { label: 'Saltar este período', icon: CalendarX, onSelect: () => saltar.mutate(true) },
            { label: 'Eliminar', icon: Trash2, danger: true, onSelect: pedirEliminar },
          ]} />
        </>} />

      <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-10">
          <Montos p={p} />
          {p.estado !== 'cancelada' && <Pagos p={p} />}
        </div>
        <div className="flex min-w-0 flex-col gap-10">
          <Documentos p={p} />
          {p.notas && <Section title="Nota"><p className="max-w-prose whitespace-pre-line text-ink-2">{p.notas}</p></Section>}
        </div>
      </div>
      {editar && <Editar p={p} onClose={() => setEditar(false)} />}
    </>
  )
}

function Montos({ p }) {
  const monedas = [['dop', 'DOP'], ['usd', 'USD']].filter(([k], i) => p[k].total > 0 || (i === 0 ? p.moneda === 'DOP' && !p.usd.total : p.moneda === 'USD' && !p.dop.total))
  const filas = [['Total', 'total'], ['Mínimo', 'minimo'], [p.sentido === 'entra' ? 'Cobrado' : 'Pagado', 'pagado'], ['Falta', 'saldo']]
    .filter(([, k]) => (k !== 'minimo' || monedas.some(([m]) => p[m].minimo)) && (k !== 'saldo' || !CERRADAS.includes(p.estado)) && (k !== 'pagado' || p.estado !== 'cancelada'))
  return (
    <Section title="Monto" actions={<Estado p={p} />}>
      <dl>
        {filas.map(([titulo, k]) => (
          <div key={k} className="flex items-baseline justify-between gap-4 border-b border-rule py-2.5 last:border-0">
            <dt className="text-ink-2">{titulo}{k === 'total' && p.monto_estimado && <span className="text-ink-3"> estimado</span>}</dt>
            <dd className="flex flex-wrap justify-end gap-x-5">
              {p.sin_monto && k !== 'pagado' ? <span className="text-ink-3">{k === 'total' ? 'Todavía sin monto' : '—'}</span>
                : monedas.map(([m, moneda]) => <span key={m} className={k === 'total' || (k === 'saldo' && p[m].saldo > 0) ? 'figure text-lg' : 'num'}>{p[m][k] === null ? '—' : exacto(p[m][k], moneda)}</span>)}
            </dd>
          </div>
        ))}
      </dl>
    </Section>
  )
}

function Pagos({ p }) {
  const { toast } = useFeedback()
  const [movimiento, setMovimiento] = useState(null)
  const [texto, setTexto] = useState('')
  const [q, setQ] = useState('')
  const [buscar, setBuscar] = useState(false)
  const abierta = p.estado !== 'pagada'
  // Una marcada a mano puede tener su pago en el banco sin vincular: eso es lo que la comprueba.
  const falta = abierta || (p.pagada_a_mano && !p.cubierta)
  const candidatos = useApi(`/facturas/periodos/${p.id}/candidatos`, { q }, { enabled: falta, placeholderData: x => x })
  const quitar = useAction(pago => api(`/facturas/periodos/${p.id}/pagos/${pago.id}`, { method: 'DELETE' }), {
    onSuccess: (_, pago) => toast('Se desvinculó el movimiento', { action: { label: 'Deshacer', run: () => vincular.mutate({ id: pago.movimiento_id, monto: pago.monto }) } }),
  })
  const vincular = useAction(m => api(`/facturas/periodos/${p.id}/pagos`, { body: { movimiento_id: m.id, monto: m.monto } }), { ok: r => (r.estado === 'pagada' ? `${r.nombre} quedó cubierta` : 'Movimiento vinculado'), onSuccess: () => { setQ(''); setTexto(''); setBuscar(false) } })
  const claros = candidatos.data?.candidatos.filter(c => c.claro) || []
  const visibles = q || buscar ? candidatos.data?.candidatos || [] : claros

  return (
    <Section title={p.sentido === 'entra' ? 'Movimiento que la cobró' : 'Movimiento que la pagó'}>
      <ul>
        {p.pagos.map(x => (
          <Movimiento key={x.id} m={{ ...x, id: x.movimiento_id }} onAbrir={setMovimiento} nota={[x.cuenta, x.monto < x.monto_movimiento - 0.01 && `parte de ${exacto(x.monto_movimiento, x.moneda)}`].filter(Boolean).join(' · ')}
            accion={<Button size="sm" variant="ghost" loading={quitar.isPending && quitar.variables?.id === x.id} onClick={() => quitar.mutate(x)}>Quitar</Button>} />
        ))}
      </ul>
      {falta && <>
        {!p.pagos.length && !visibles.length && !candidatos.isLoading && !q && <p className="py-2 text-ink-2">{claros.length || buscar ? 'No hay nada parecido cerca de esa fecha.' : 'Todavía no se ve en el banco.'}</p>}
        {visibles.length > 0 && <>
          <h3 className="pt-2 pb-1 text-sm text-ink-2">{q ? 'Resultados' : claros.length ? 'Probablemente este' : 'Cerca de esa fecha'}</h3>
          <ul>
            {visibles.map(m => (
              <Movimiento key={m.id} m={{ ...m, monto: Math.abs(m.monto) }} onAbrir={setMovimiento} nota={[m.cuenta, razones(m.razones), m.libre < Math.abs(m.monto) - 0.01 && `quedan ${exacto(m.libre, m.moneda)}`].filter(Boolean).join(' · ')}
                accion={<Button size="sm" loading={vincular.isPending && vincular.variables?.id === m.id} onClick={() => vincular.mutate({ id: m.id })}>Vincular</Button>} />
            ))}
          </ul>
        </>}
        {q && candidatos.data && !visibles.length && <p className="py-2 text-ink-2">Ningún movimiento libre con "{q}".</p>}
        {buscar || q ? (
          <form className="mt-3 flex gap-2" onSubmit={e => { e.preventDefault(); setQ(texto.trim()) }} role="search">
            <Input type="search" aria-label="Buscar movimiento por concepto o monto" placeholder="Concepto o monto" value={texto} onChange={e => { setTexto(e.target.value); if (!e.target.value) setQ('') }} autoFocus />
            <Button type="submit" icon={Search} loading={candidatos.isFetching}>Buscar</Button>
          </form>
        ) : <Button size="sm" variant="ghost" icon={Search} className="mt-2 -ml-2.5" onClick={() => setBuscar(true)}>{visibles.length || p.pagos.length ? 'Buscar otro movimiento' : 'Buscar el movimiento'}</Button>}
      </>}
      {movimiento && <TransactionEditor transactionId={movimiento} onClose={() => setMovimiento(null)} />}
    </Section>
  )
}

function Movimiento({ m, nota, accion, onAbrir }) {
  return (
    <li className="grid grid-cols-[3.25rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b border-rule py-2.5 last:border-0">
      <Dia iso={m.fecha} />
      <span className="min-w-0">
        <button type="button" className="block max-w-full text-left font-medium wrap-anywhere hover:underline" onClick={() => onAbrir(m.id)}>{m.concepto}</button>
        <span className="block text-sm text-ink-3">{nota}</span>
      </span>
      <span className="flex flex-col items-end gap-1.5"><span className="num font-medium">{exacto(m.monto, m.moneda)}</span>{accion}</span>
    </li>
  )
}

function Editar({ p, onClose }) {
  const usdPropio = p.moneda === 'USD'
  const conUsd = p.clase === 'tarjeta' || p.usd.total > 0
  const campos = [!usdPropio && ['dop', 'Monto en RD$'], (usdPropio || conUsd) && ['usd', 'Monto en US$'], p.clase === 'tarjeta' && !usdPropio && ['minimo_dop', 'Mínimo en RD$'], p.clase === 'tarjeta' && ['minimo_usd', 'Mínimo en US$']].filter(Boolean)
  const inicial = { vence: p.vence || '', periodo: p.periodo, notas: p.notas || '', pagada_el: p.pagada_el || '', dop: p.dop.total || '', usd: p.usd.total || '', minimo_dop: p.dop.minimo ?? '', minimo_usd: p.usd.minimo ?? '' }
  const [v, setV] = useState(inicial)
  const campo = k => ({ value: v[k], onChange: e => setV(x => ({ ...x, [k]: e.target.value })) })
  const guardar = useAction(body => api(`/facturas/periodos/${p.id}`, { method: 'PUT', body }), { ok: 'Guardado', onSuccess: onClose })
  const enviar = e => {
    e.preventDefault()
    const cambios = Object.fromEntries(Object.entries(v).filter(([k, x]) => String(x) !== String(inicial[k])))
    return Object.keys(cambios).length ? guardar.mutate(cambios) : onClose()
  }
  return (
    <Sheet open onClose={onClose} title="Editar factura" description={`${p.nombre}, ${nombrePeriodo(p.periodo)}`}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button type="submit" form="factura" variant="primary" loading={guardar.isPending}>Guardar</Button></>}>
      <form id="factura" onSubmit={enviar} className="flex flex-col gap-5">
        <div className="grid grid-cols-2 gap-3">{campos.map(([k, label]) => <Field key={k} label={label} optional={k.startsWith('minimo')}><Input type="number" inputMode="decimal" min="0" step="0.01" {...campo(k)} /></Field>)}</div>
        <Field label="Vence"><Input type="date" required {...campo('vence')} /></Field>
        {p.pagada_a_mano && !p.pagos.length && <Field label={p.sentido === 'entra' ? 'Se cobró el' : 'Se pagó el'}><Input type="date" required {...campo('pagada_el')} /></Field>}
        <Field label="Período" hint="El mes que cubre, como 2026-12."><Input required maxLength={20} {...campo('periodo')} /></Field>
        <Field label="Nota" optional><Textarea maxLength={2000} rows={4} {...campo('notas')} /></Field>
      </form>
    </Sheet>
  )
}
