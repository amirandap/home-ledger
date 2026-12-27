import { useState } from 'react'
import { ExternalLink, FileText, Paperclip, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import { api, urlArchivo } from '@/lib/api'
import { fecha } from '@/lib/format'
import { useAction } from '@/lib/queries'
import Button from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { useFeedback } from '@/components/ui/Feedback'
import { Field, Input } from '@/components/ui/Field'
import { Menu } from '@/components/ui/Menu'
import { Section } from '@/components/ui/Page'
import { useSubida } from '@/lib/useSubida'
import { exacto } from './comun'

const TIPO = { factura: 'Factura', comprobante: 'Comprobante de pago', estado: 'Estado de cuenta' }

export default function Documentos({ p }) {
  const { confirm } = useFeedback()
  const [visto, setVisto] = useState(null)
  const [nota, setNota] = useState(null)
  const { elegir, subiendo, campo } = useSubida({ ok: d => (d.aplicada ? `Guardada. El monto quedó en ${exacto(d.monto, p.moneda)}` : 'Archivo guardado'), onSuccess: d => setVisto(d.id) })
  const quitar = useAction(d => api(`/documentos/${d.id}`, { method: 'DELETE' }), { ok: 'Archivo eliminado' })
  const usar = useAction(d => api(`/facturas/periodos/${p.id}`, { method: 'PUT', body: { ...(d.monto && { [p.moneda === 'USD' ? 'usd' : 'dop']: d.monto }), ...(d.vence && { vence: d.vence }) } }), { ok: 'Se usó el monto de la factura' })
  const total = p.moneda === 'USD' ? p.usd.total : p.dop.total
  const visibles = p.documentos.filter(d => d.disponible)
  const actual = visibles.find(d => d.id === visto) || visibles[0]
  const pedirQuitar = async d => { if (await confirm({ title: `Eliminar "${d.nombre}"`, body: 'El archivo se borra y no se puede recuperar.', action: 'Eliminar', danger: true })) quitar.mutate(d) }

  return (
    <Section title="Archivos" actions={<Menu trigger={<Button size="sm" icon={Paperclip} loading={subiendo}>Adjuntar</Button>} items={[
      { label: 'Factura', onSelect: () => elegir({ tipo: 'factura', periodo_id: p.id }) }, { label: 'Comprobante de pago', onSelect: () => elegir({ tipo: 'comprobante', periodo_id: p.id }) },
    ]} />}>
      {campo}
      {!p.documentos.length && <p className="py-2 text-ink-2">Ninguno. Puedes adjuntar la factura o el comprobante, en PDF o foto.</p>}
      <ul>
        {p.documentos.map(d => {
          const distinto = d.tipo === 'factura' && p.estado !== 'pagada' && ((d.monto && Math.abs(d.monto - total) > 0.01) || (d.vence && d.vence !== p.vence))
          return (
            <li key={d.id} className="border-b border-rule py-2.5 last:border-0">
              <div className="flex items-start gap-3">
                <FileText className="mt-0.5 size-5 shrink-0 text-ink-3" aria-hidden />
                <span className="min-w-0 flex-1">
                  {d.disponible ? <a href={urlArchivo(d.id)} target="_blank" rel="noreferrer" className="font-medium wrap-anywhere hover:underline">{d.nombre}</a> : <span className="font-medium wrap-anywhere">{d.nombre}</span>}
                  <span className="block text-sm text-ink-3">{[TIPO[d.tipo], d.subido && fecha(d.subido), d.via === 'movimiento' && 'adjunto al movimiento', !d.disponible && (d.tipo === 'estado' ? 'llegó sin el archivo original' : 'el archivo ya no está en el servidor')].filter(Boolean).join(' · ')}</span>
                  {d.notas && <span className="block text-sm whitespace-pre-line text-ink-2">{d.notas}</span>}
                </span>
                {d.tipo !== 'estado' && <Menu label={`Acciones de ${d.nombre}`} items={[
                  d.disponible && { label: 'Abrir aparte', icon: ExternalLink, onSelect: () => window.open(urlArchivo(d.id), '_blank', 'noopener') },
                  { label: d.notas ? 'Editar nota' : 'Agregar nota', icon: Pencil, onSelect: () => setNota(d) },
                  { label: 'Reemplazar', icon: RefreshCw, onSelect: () => elegir({ tipo: d.tipo, reemplaza: d.id }) }, null,
                  { label: 'Eliminar', icon: Trash2, danger: true, onSelect: () => pedirQuitar(d) },
                ]} />}
              </div>
              {distinto && (
                <p className="mt-1.5 ml-8 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-2">
                  La factura dice {[d.monto && exacto(d.monto, p.moneda), d.vence && `vence el ${fecha(d.vence)}`].filter(Boolean).join(', ')}.
                  <button type="button" className="link" disabled={usar.isPending} onClick={() => usar.mutate(d)}>Usar esos datos</button>
                </p>
              )}
            </li>
          )
        })}
      </ul>
      {visibles.length > 1 && <div className="my-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">{visibles.map(d => <button key={d.id} type="button" aria-pressed={d.id === actual.id} className={d.id === actual.id ? 'font-semibold' : 'link'} onClick={() => setVisto(d.id)}>{TIPO[d.tipo]}</button>)}</div>}
      {actual && <Vista key={actual.id} d={actual} />}
      {nota && <Nota d={nota} onClose={() => setNota(null)} />}
    </Section>
  )
}

/** El teléfono no muestra bien un PDF incrustado: ahí se abre aparte. */
function Vista({ d }) {
  const [falla, setFalla] = useState(false)
  if (d.imagen) return falla ? <p className="py-2 text-sm text-ink-3">No se pudo mostrar la imagen.</p> : <img src={urlArchivo(d.id)} alt={d.nombre} onError={() => setFalla(true)} className="mt-2 max-h-[32rem] w-full rounded-md bg-sunken object-contain" />
  return <iframe src={urlArchivo(d.id)} title={d.nombre} className="mt-2 hidden h-[32rem] w-full rounded-md border border-rule bg-sunken lg:block" />
}

function Nota({ d, onClose }) {
  const [texto, setTexto] = useState(d.notas || '')
  const guardar = useAction(notas => api(`/documentos/${d.id}`, { method: 'PUT', body: { notas } }), { ok: 'Nota guardada', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Nota del archivo" description={d.nombre} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="nota" loading={guardar.isPending}>Guardar</Button></>}>
      <form id="nota" onSubmit={e => { e.preventDefault(); guardar.mutate(texto) }}><Field label="Nota"><Input value={texto} onChange={e => setTexto(e.target.value)} maxLength={2000} autoFocus /></Field></form>
    </Dialog>
  )
}
