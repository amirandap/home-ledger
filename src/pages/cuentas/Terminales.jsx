import { useState } from 'react'
import { Plus } from 'lucide-react'
import { api } from '@/lib/api'
import { fecha, mesCorto, numero, plural } from '@/lib/format'
import { useAccounts, useAction, useApi } from '@/lib/queries'
import DataTable from '@/components/DataTable'
import Button from '@/components/ui/Button'
import Combobox from '@/components/ui/Combobox'
import { Sheet } from '@/components/ui/Dialog'
import { Async, useFeedback } from '@/components/ui/Feedback'
import { Checkbox, Field, Input } from '@/components/ui/Field'
import { Section } from '@/components/ui/Page'

const mesAnio = m => `${mesCorto(m)} ${m.slice(0, 4)}`
const cuanto = t => [t.movimientos && plural(t.movimientos, 'movimiento', 'movimientos'), t.estados && plural(t.estados, 'estado', 'estados'), t.avisos && plural(t.avisos, 'aviso', 'avisos')].filter(Boolean).join(', ')
const soltar = terminal => api('/cuentas/terminales', { method: 'DELETE', params: { terminal } })

/** Solo una tarjeta cambia de número: el nombre de un banco vale siempre. */
function vigencia(t) {
  if (!t.es_tarjeta) return ''
  if (t.vigente) return t.desde ? `Vigente desde ${mesAnio(t.desde)}` : 'Vigente'
  return t.desde && t.hasta ? `${mesAnio(t.desde)} a ${mesAnio(t.hasta)}` : t.hasta ? `Hasta ${mesAnio(t.hasta)}` : 'Anterior'
}

/** Asigna y ofrece deshacer. `d.reemplaza` son las tarjetas que dejan de ser la vigente. */
function useAsignar(nombreDe, onSuccess) {
  const { toast } = useFeedback()
  const deshacer = useAction(soltar, { ok: 'Quedó sin asignar otra vez' })
  return useAction(body => api('/cuentas/terminales', { method: 'PUT', body }), {
    onSuccess: (d, { nuevo }) => {
      toast(`${d.terminal} es de ${nombreDe(d.cuenta_id)}${d.reemplaza.length ? ` y reemplaza a ${d.reemplaza.join(', ')}` : ''}`, nuevo ? { action: { label: 'Deshacer', run: () => deshacer.mutate(d.terminal) } } : undefined)
      onSuccess?.()
    },
  })
}

export default function Terminales() {
  const q = useApi('/cuentas/terminales')
  const { cuentas, opciones, query } = useAccounts()
  const [editando, setEditando] = useState(null)
  const nombreDe = id => cuentas.find(c => c.id === id)?.nombre || ''
  const asignar = useAsignar(nombreDe)
  return (
    <Async query={query.data ? q : query} rows={8}>
      {d => {
        const vacias = cuentas.filter(c => c.activa && !c.terminales.length && !c.hijas)
        return (
          <div className="flex flex-col gap-10">
            {d.sin_asignar.length > 0 && (
              <Section title="Sin asignar" note="No cuentan en ningún saldo ni en ninguna tarjeta.">
                <ul>
                  {d.sin_asignar.map(t => (
                    <li key={t.terminal} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 border-b border-rule py-3 last:border-0">
                      <span className="min-w-0">
                        <span className="block font-medium">{t.terminal}</span>
                        <span className="block text-sm text-ink-3">{cuanto(t)}{t.primero && `, ${t.primero === t.ultimo ? `del ${fecha(t.primero)}` : `del ${fecha(t.primero)} al ${fecha(t.ultimo)}`}`}</span>
                      </span>
                      <span className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                        {t.sugerida && <Button disabled={asignar.isPending} onClick={() => asignar.mutate({ terminal: t.terminal, cuenta_id: t.sugerida, nuevo: true })}>Es de {nombreDe(t.sugerida)}</Button>}
                        <Combobox className="min-w-44 flex-1 sm:w-52 sm:flex-none" aria-label={`Cuenta de ${t.terminal}`} placeholder={t.sugerida ? 'Otra cuenta' : '¿De qué cuenta es?'} value={null} options={opciones} onChange={id => id && asignar.mutate({ terminal: t.terminal, cuenta_id: id, nuevo: true })} />
                      </span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            <Section title="Asignados" actions={<Button size="sm" icon={Plus} onClick={() => setEditando({ nuevo: true })}>Agregar</Button>}
              note="Una tarjeta renovada es un número nuevo de la misma cuenta. Las cuentas de ahorro usan el nombre del banco.">
              {vacias.length > 0 && <p className="mb-2 text-sm text-warn">{vacias.map(c => c.nombre).join(', ')} no {vacias.length === 1 ? 'recibe' : 'reciben'} movimientos: {vacias.length === 1 ? 'le' : 'les'} falta un terminal.</p>}
              <DataTable label="Terminales asignados" data={d.terminales.map(t => ({ ...t, id: t.terminal, cuenta: nombreDe(t.cuenta_id), es_tarjeta: cuentas.find(c => c.id === t.cuenta_id)?.tipo === 'tarjeta' }))} pageSize={100} initialSort={[{ id: 'cuenta', desc: false }, { id: 'ultimo', desc: true }]} onRowClick={setEditando} columns={[
                { id: 'cuenta', header: 'Cuenta', accessorKey: 'cuenta', cell: x => x.getValue() },
                { id: 'terminal', header: 'Terminal', accessorKey: 'terminal', meta: { mobile: 'title' }, cell: x => <span className="font-medium">{x.getValue()}</span> },
                { id: 'vigencia', header: 'Vigencia', accessorFn: vigencia, meta: { mobile: 'value', width: 'w-full' }, cell: x => <span className={x.row.original.vigente ? undefined : 'text-ink-3'}>{x.getValue()}</span> },
                { id: 'ultimo', header: 'Último', accessorFn: t => t.ultimo, cell: x => <span className="num"><span className="fila-tabla:hidden">Último </span>{fecha(x.getValue())}</span> },
                { id: 'estados', header: 'Estados', accessorKey: 'estados', meta: { align: 'right', mobile: 'hide' }, cell: x => <span className="num">{numero(x.getValue())}</span> },
                { id: 'movimientos', header: 'Movimientos', accessorKey: 'movimientos', meta: { align: 'right', mobile: 'hide' }, cell: x => <span className="num">{numero(x.getValue())}</span> },
              ]} />
            </Section>
            {editando && <TerminalSheet t={editando} cuentas={cuentas} opciones={opciones} nombreDe={nombreDe} onClose={() => setEditando(null)} />}
          </div>
        )
      }}
    </Async>
  )
}

function TerminalSheet({ t, cuentas, opciones, nombreDe, onClose }) {
  const { confirm } = useFeedback()
  const [v, setV] = useState({ terminal: t.terminal || '', cuenta_id: t.cuenta_id ?? null, vigente: t.vigente ?? true, desde: t.desde || '', hasta: t.hasta || '' })
  const guardar = useAsignar(nombreDe, onClose)
  const quitar = useAction(() => soltar(t.terminal), { ok: `${t.terminal} quedó sin asignar`, onSuccess: onClose })
  const cuenta = cuentas.find(c => c.id === v.cuenta_id)
  const esTarjeta = cuenta?.tipo === 'tarjeta'
  const nombre = v.terminal.trim()
  const dudoso = esTarjeta && nombre && !/\d{4}/.test(nombre)
  const mal = v.desde && v.hasta && v.desde > v.hasta ? 'Termina antes de empezar' : null
  const listo = nombre && v.cuenta_id && !mal
  const reemplaza = esTarjeta && v.vigente && !(t.vigente && t.cuenta_id === v.cuenta_id) ? cuenta.terminales[0] : null

  const pedirQuitar = async () => {
    if (await confirm({ title: `Quitar ${t.terminal} de ${nombreDe(t.cuenta_id)}`, body: t.movimientos ? `Sus ${plural(t.movimientos, 'movimiento', 'movimientos')} no se borran, pero dejan de contar en ${nombreDe(t.cuenta_id)} hasta que lo asignes otra vez.` : 'No tiene movimientos.', action: 'Quitar', danger: true })) quitar.mutate()
  }
  return (
    <Sheet open onClose={onClose} title={t.nuevo ? 'Agregar terminal' : t.terminal} description={t.nuevo ? undefined : cuanto(t) || 'Todavía sin movimientos'}
      footer={<>{!t.nuevo && <Button variant="danger" className="mr-auto" loading={quitar.isPending} onClick={pedirQuitar}>Quitar</Button>}<Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="terminal" disabled={!listo} loading={guardar.isPending}>Guardar</Button></>}>
      <form id="terminal" className="flex flex-col gap-5" onSubmit={e => { e.preventDefault(); if (listo) guardar.mutate({ terminal: nombre, cuenta_id: v.cuenta_id, vigente: v.vigente, desde: v.desde || null, hasta: v.vigente ? null : v.hasta || null }) }}>
        {t.nuevo && <Field label="Terminal" hint="La marca y los últimos 4 dígitos, como VISA-1234, o el nombre del banco."><Input value={v.terminal} onChange={e => setV(x => ({ ...x, terminal: e.target.value }))} maxLength={100} autoComplete="off" autoFocus /></Field>}
        <Field label="Cuenta" error={dudoso ? 'Parece el nombre de un banco. Normalmente va en la cuenta de ahorro, no en una tarjeta.' : null}><Combobox value={v.cuenta_id} options={opciones} clearable={false} onChange={cuenta_id => setV(x => ({ ...x, cuenta_id }))} /></Field>
        {esTarjeta && <>
          <Checkbox label="Es la tarjeta vigente" hint={reemplaza && reemplaza !== nombre ? `Reemplaza a ${reemplaza}.` : 'La que usas ahora. Los estados nuevos se guardan con este número.'} checked={v.vigente} onChange={e => setV(x => ({ ...x, vigente: e.target.checked }))} />
          <div className="grid grid-cols-2 gap-4">
            <Field label="Desde" optional><Input type="month" value={v.desde} onChange={e => setV(x => ({ ...x, desde: e.target.value }))} /></Field>
            {!v.vigente && <Field label="Hasta" optional error={mal}><Input type="month" value={v.hasta} onChange={e => setV(x => ({ ...x, hasta: e.target.value }))} /></Field>}
          </div>
        </>}
      </form>
    </Sheet>
  )
}
