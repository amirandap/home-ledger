import { useDeferredValue, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import CategoryPicker from '@/components/CategoryPicker'
import DataTable from '@/components/DataTable'
import Button from '@/components/ui/Button'
import Combobox from '@/components/ui/Combobox'
import { Dialog, Sheet } from '@/components/ui/Dialog'
import { Async, Empty, useFeedback } from '@/components/ui/Feedback'
import { Checkbox, Field, Input } from '@/components/ui/Field'
import Status from '@/components/ui/Status'
import { api } from '@/lib/api'
import { numero, plural } from '@/lib/format'
import { useAction, useApi, useCategories } from '@/lib/queries'
import { useReversible } from '@/lib/useReversible'

export default function Reglas() {
  const { toast } = useFeedback()
  const { nombre, porId } = useCategories()
  const q = useApi('/reglas')
  const [editando, setEditando] = useState(null)
  const [simulacion, setSimulacion] = useState(null)
  const simular = useAction(() => api('/reglas/aplicar', { method: 'POST', params: { simular: 1 } }), { onSuccess: r => (r.total ? setSimulacion(r) : toast('Las reglas no encuentran nada nuevo que categorizar')) })
  const color = id => { let c = porId.get(id); while (c?.parent_id && porId.has(c.parent_id)) c = porId.get(c.parent_id); return c?.color || 'var(--series-rest)' }

  const conFactura = q.data?.some(r => r.plantilla)
  const columnas = [
    { id: 'pattern', header: 'Si el concepto contiene', accessorKey: 'pattern', meta: { mobile: 'title', wrap: true, width: 'w-full min-w-52' }, cell: c => <span className="wrap-anywhere">{c.getValue()}</span> },
    { id: 'categoria', header: 'Va en', accessorFn: r => nombre(r.categoria_id) || '', meta: { filter: 'select' }, cell: c => <span className="inline-flex items-center gap-2"><span className="size-2 shrink-0 rounded-full" style={{ background: color(c.row.original.categoria_id) }} aria-hidden />{c.getValue()}</span> },
    ...(conFactura ? [{ id: 'plantilla', header: 'Factura', accessorKey: 'plantilla', cell: c => c.getValue() || <span className="text-ink-3">—</span> }] : []),
    { id: 'coincidencias', header: 'Coincidencias', accessorKey: 'coincidencias', meta: { align: 'right' }, cell: c => <span className="num">{numero(c.getValue())}<span className="fila-tabla:hidden"> {c.getValue() === 1 ? 'coincidencia' : 'coincidencias'}</span></span> },
    { id: 'prioridad', header: 'Prioridad', accessorKey: 'prioridad', meta: { align: 'right', mobile: 'hide' }, cell: c => <span className="num">{numero(c.getValue())}</span> },
    { id: 'enabled', header: 'Estado', accessorFn: r => (r.enabled ? 'Activa' : 'Apagada'), meta: { mobile: 'value' }, cell: c => <Status tone={c.row.original.enabled ? 'good' : 'idle'}>{c.getValue()}</Status> },
  ]

  return (
    <Async query={q} rows={8}>
      {reglas => (
        <>
          {!reglas.length ? <Empty title="Todavía no hay reglas" action={<Button variant="primary" icon={Plus} onClick={() => setEditando({})}>Agregar regla</Button>}>Una regla pone la categoría sola cuando el concepto contiene un texto.</Empty> : (
            <DataTable label="Reglas" data={reglas} columns={columnas} searchable searchPlaceholder="Buscar regla" onRowClick={setEditando} rowClass={r => (r.enabled ? undefined : 'text-ink-3')} empty="Ninguna regla coincide"
              toolbar={<span className="ml-auto flex flex-wrap gap-2">
                <Button loading={simular.isPending} onClick={() => simular.mutate()}>Aplicar a lo que falta</Button>
                <Button variant="primary" icon={Plus} onClick={() => setEditando({})}>Agregar regla</Button>
              </span>} />
          )}
          {editando && <Editor regla={editando} onClose={() => setEditando(null)} />}
          {simulacion && <Simulacion resultado={simulacion} reglas={reglas} onClose={() => setSimulacion(null)} />}
        </>
      )}
    </Async>
  )
}

function Editor({ regla, onClose }) {
  const nueva = !regla.id
  const { hacer, haciendo } = useReversible()
  const [f, setF] = useState({ pattern: regla.pattern || '', categoria_id: regla.categoria_id || null, prioridad: regla.prioridad ?? 0, plantilla_id: regla.plantilla_id ?? null, enabled: regla.enabled ?? true })
  const [aplicar, setAplicar] = useState(true)
  const recurrentes = useApi('/facturas/plantillas').data?.plantillas || []
  const texto = useDeferredValue(f.pattern.trim())
  const vista = useApi('/reglas/coincidencias', { pattern: texto }, { enabled: texto.length > 1, placeholderData: previo => previo })
  const guardar = useAction(() => (nueva
    ? api('/reglas', { body: { ...f, aplicar: aplicar && f.enabled } })
    : api(`/reglas/${regla.id}`, { method: 'PUT', body: f })), {
    ok: r => (r.aplicados ? `Regla creada: ${plural(r.aplicados, 'movimiento categorizado', 'movimientos categorizados')}` : nueva ? 'Regla creada' : 'Regla guardada'), onSuccess: onClose,
  })
  const borrar = () => hacer({
    run: () => api(`/reglas/${regla.id}`, { method: 'DELETE' }), texto: 'Regla borrada', luego: onClose,
    deshacer: () => api('/reglas', { body: { pattern: regla.pattern, categoria_id: regla.categoria_id, prioridad: regla.prioridad, enabled: regla.enabled, plantilla_id: regla.plantilla_id } }),
  })
  const poner = k => v => setF(x => ({ ...x, [k]: v }))
  const c = texto.length > 1 && vista.data

  return (
    <Sheet open onClose={onClose} title={nueva ? 'Agregar regla' : 'Editar regla'}
      footer={<>
        {!nueva && <Button variant="danger" icon={Trash2} className="mr-auto" disabled={haciendo} onClick={borrar}>Borrar</Button>}
        <Button onClick={onClose}>Cancelar</Button>
        <Button variant="primary" type="submit" form="regla" loading={guardar.isPending} disabled={f.pattern.trim().length < 2 || !f.categoria_id}>{nueva ? 'Agregar regla' : 'Guardar regla'}</Button>
      </>}>
      <form id="regla" className="flex flex-col gap-5" onSubmit={e => { e.preventDefault(); guardar.mutate() }}>
        <Field label="Si el concepto contiene" hint={c ? (c.n ? `${plural(c.n, 'coincidencia', 'coincidencias')}: ${c.ejemplos.join(', ')}${c.n > c.ejemplos.length ? '…' : ''}` : 'Ningún movimiento lo contiene todavía') : 'No distingue mayúsculas.'}>
          <Input value={f.pattern} maxLength={200} autoFocus={nueva} onChange={e => poner('pattern')(e.target.value)} />
        </Field>
        <Field label="Va en la categoría"><CategoryPicker value={f.categoria_id} onChange={poner('categoria_id')} /></Field>
        {recurrentes.length > 0 && <Field label="Es el pago de" optional hint="Al llegar en un estado, queda unido a esa factura.">
          <Combobox value={f.plantilla_id} onChange={poner('plantilla_id')} placeholder="Ninguna factura" options={recurrentes.map(p => ({ value: p.id, label: p.nombre }))} />
        </Field>}
        <Field label="Prioridad" hint="Si coinciden varias reglas gana la mayor; a igual prioridad, la del texto más largo.">
          <Input type="number" min="-1000" max="1000" step="1" required className="max-w-32" value={f.prioridad} onChange={e => poner('prioridad')(e.target.value)} />
        </Field>
        <Checkbox label="Activa" checked={f.enabled} onChange={e => poner('enabled')(e.target.checked)} />
        {nueva && f.enabled && c?.sin_categoria > 0 && <Checkbox label={`Categorizar ahora ${c.sin_categoria === 1 ? 'el movimiento' : `los ${numero(c.sin_categoria)} movimientos`} sin categoría`} checked={aplicar} onChange={e => setAplicar(e.target.checked)} />}
      </form>
    </Sheet>
  )
}

function Simulacion({ resultado, reglas, onClose }) {
  const { nombre } = useCategories()
  const aplicar = useAction(() => api('/reglas/aplicar', { method: 'POST' }), { ok: r => `${plural(r.total, 'movimiento categorizado', 'movimientos categorizados')}`, onSuccess: onClose })
  const filas = resultado.porRegla.map(p => ({ ...p, regla: reglas.find(r => r.id === p.id) })).filter(p => p.regla).sort((a, b) => b.n - a.n)
  return (
    <Dialog open onClose={onClose} title={`${plural(resultado.total, 'movimiento recibiría', 'movimientos recibirían')} categoría`} description="Lo que ya tiene categoría no cambia."
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={aplicar.isPending} onClick={() => aplicar.mutate()}>Categorizar {numero(resultado.total)}</Button></>}>
      <ul>
        {filas.map(p => (
          <li key={p.id} className="flex items-baseline justify-between gap-4 border-t border-rule py-2">
            <span className="min-w-0 wrap-anywhere">{p.regla.pattern} <span className="text-ink-3">va en {nombre(p.regla.categoria_id)}</span></span>
            <span className="num shrink-0">{numero(p.n)}</span>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
