import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Trash2 } from 'lucide-react'
import { api, urlArchivo } from '@/lib/api'
import { fecha, fechaDia } from '@/lib/format'
import { useAction, useApi } from '@/lib/queries'
import TransactionEditor from '@/components/TransactionEditor'
import Button from '@/components/ui/Button'
import Combobox from '@/components/ui/Combobox'
import { Async, Empty, useFeedback } from '@/components/ui/Feedback'
import { Section } from '@/components/ui/Page'
import { Dia, exacto, Exacto, nombrePeriodo, razones } from './comun'

const SEGURA = 90
const enlazar = s => api(`/facturas/periodos/${s.periodo.id}/pagos`, { body: { movimiento_id: s.movimiento.id } })
const soltar = (s, r) => api(`/facturas/periodos/${s.periodo.id}/pagos/${r.pagos.find(p => p.movimiento_id === s.movimiento.id).id}`, { method: 'DELETE' })

/** Movimientos que parecen pagar una factura abierta. */
export default function Conciliar() {
  const q = useApi('/facturas/sugerencias')
  const sueltos = useApi('/documentos/sueltos')
  const [movimiento, setMovimiento] = useState(null)
  const { toast } = useFeedback()
  const vincular = useAction(s => enlazar(s), {
    onSuccess: (r, s) => toast(`${r.nombre} de ${nombrePeriodo(r.periodo)}: ${r.estado === 'pagada' ? 'pagada' : 'abonada'}`, { action: { label: 'Deshacer', run: () => deshacer.mutate([[s, r]]) } }),
  })
  const deshacer = useAction(async pares => { for (const [s, r] of pares) await soltar(s, r) }, { ok: 'Se desvinculó' })
  const todas = useAction(async lista => {
    const hechas = []
    for (const s of lista) hechas.push([s, await enlazar(s)])
    return hechas
  }, { onSuccess: hechas => toast(`${hechas.length} facturas quedaron vinculadas`, { action: { label: 'Deshacer', run: () => deshacer.mutate(hechas) } }) })

  return (
    <div className="flex flex-col gap-10">
      <Async query={q} rows={8}>
        {({ sugerencias }) => {
          const seguras = sugerencias.filter(s => s.puntaje >= SEGURA)
          return (
            <Section title="Pagos que parecen de una factura" actions={seguras.length > 1 && <Button size="sm" loading={todas.isPending} onClick={() => todas.mutate(seguras)}>Vincular las {seguras.length} seguras</Button>}>
              {!sugerencias.length && <Empty title="No hay nada por vincular">Cuando un movimiento se parezca a una factura abierta, aparece aquí.</Empty>}
              <ul>
                {sugerencias.map(s => (
                  <li key={`${s.periodo.id}-${s.movimiento.id}`} className="grid grid-cols-[3.25rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 border-b border-rule py-3 last:border-0 md:grid-cols-[3.25rem_minmax(0,1.1fr)_1rem_minmax(0,1fr)_8rem_auto]">
                    <Dia iso={s.movimiento.fecha} />
                    <span className="min-w-0">
                      <button type="button" className="block max-w-full text-left font-medium wrap-anywhere hover:underline" onClick={() => setMovimiento(s.movimiento.id)}>{s.movimiento.concepto}</button>
                      <span className="block text-sm text-ink-3">{s.movimiento.cuenta}</span>
                    </span>
                    <ArrowRight className="hidden size-4 text-ink-3 md:block" aria-hidden />
                    <span className="order-1 col-span-2 col-start-2 min-w-0 md:order-none md:col-span-1 md:col-start-auto">
                      <Link to={`/pagos?factura=${s.periodo.id}`} className="font-medium hover:underline"><span className="text-ink-3 md:hidden">Paga </span>{s.periodo.nombre}</Link>
                      <span className="block text-sm text-ink-3">{nombrePeriodo(s.periodo.periodo)}, vence {fechaDia(s.periodo.vence)}</span>
                    </span>
                    <span className="flex flex-col items-end">
                      <span className="num font-medium">{exacto(Math.abs(s.movimiento.monto), s.movimiento.moneda)}</span>
                      {!s.razones.includes('Mismo monto') && <span className="text-sm text-ink-3">de <Exacto dop={s.periodo.dop.saldo} usd={0} /></span>}
                    </span>
                    <span className="order-2 col-span-2 col-start-2 md:order-none md:col-span-1 md:col-start-auto"><Button size="sm" loading={vincular.isPending && vincular.variables === s} onClick={() => vincular.mutate(s)}>Vincular</Button></span>
                    <span className="order-1 col-span-2 col-start-2 text-sm text-ink-2 md:order-none md:col-span-4 md:col-start-2"><span className="num font-medium">{s.puntaje}%</span> {razones(s.razones)}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )
        }}
      </Async>
      {sueltos.data?.documentos.length > 0 && <Sueltos documentos={sueltos.data.documentos} />}
      {movimiento && <TransactionEditor transactionId={movimiento} onClose={() => setMovimiento(null)} />}
    </div>
  )
}

/** Facturas subidas que no se supo de quién son. */
function Sueltos({ documentos }) {
  const { confirm } = useFeedback()
  const q = useApi('/facturas', { todas: 1 })
  const opciones = useMemo(() => [...(q.data?.periodos || []), ...(q.data?.pagadas || [])].filter(p => p.id).map(p => ({ value: p.id, label: p.nombre, detail: nombrePeriodo(p.periodo) })), [q.data])
  const asignar = useAction(({ d, periodo }) => api(`/documentos/${d.id}`, { method: 'PUT', body: { periodo_id: periodo } }), { ok: 'Archivo asignado' })
  const quitar = useAction(d => api(`/documentos/${d.id}`, { method: 'DELETE' }), { ok: 'Archivo eliminado' })
  return (
    <Section title="Facturas subidas sin asignar">
      <ul>
        {documentos.map(d => (
          <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-rule py-2.5 last:border-0">
            <span className="min-w-0 flex-1 basis-60">
              <a href={urlArchivo(d.id)} target="_blank" rel="noreferrer" className="link wrap-anywhere">{d.nombre}</a>
              <span className="block text-sm text-ink-3">{[d.proveedor, d.monto && exacto(d.monto), d.vence && `vence el ${fecha(d.vence)}`].filter(Boolean).join(' · ') || `Subida el ${fecha(d.subido)}`}</span>
            </span>
            <span className="flex w-full items-center gap-2 sm:w-80">
              <Combobox aria-label={`Factura de ${d.nombre}`} value={null} onChange={periodo => periodo && asignar.mutate({ d, periodo })} options={opciones} placeholder="¿De cuál factura es?" className="min-w-0 flex-1" />
              <Button variant="ghost" size="sm" icon={Trash2} aria-label={`Eliminar ${d.nombre}`} onClick={async () => { if (await confirm({ title: `Eliminar "${d.nombre}"`, body: 'El archivo se borra y no se puede recuperar.', action: 'Eliminar', danger: true })) quitar.mutate(d) }} />
            </span>
          </li>
        ))}
      </ul>
    </Section>
  )
}
