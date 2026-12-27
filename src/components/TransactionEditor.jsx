import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ExternalLink, Paperclip, X } from 'lucide-react'
import { api, urlArchivo } from '@/lib/api'
import { fecha, fechaLarga, mayuscula, money, numero, TIPOS } from '@/lib/format'
import { FRESCO, useAction, useApi, useCategories } from '@/lib/queries'
import { useSubida } from '@/lib/useSubida'
import { Amount } from './ui/Amount'
import Button from './ui/Button'
import { Checkbox, Field, Input, Segmented } from './ui/Field'
import { ErrorState, Skeleton, useFeedback } from './ui/Feedback'
import { Sheet } from './ui/Dialog'
import CategoryPicker from './CategoryPicker'

const ESTADO_AVISO = { pendiente: 'Aviso del banco, todavía sin confirmar por el estado de cuenta.', sin_liquidar: 'Aviso que nunca apareció en un estado: es probable que el cargo se haya caído.' }

/**
 * Editor de un movimiento: categoría, tipo, aplicar a los iguales y crear la
 * regla. Se abre desde cualquier tabla con el id (negativo si es un aviso).
 */
export default function TransactionEditor({ transactionId, onClose, onSaved }) {
  const q = useApi(`/movimientos/${transactionId}`, undefined, FRESCO)
  const m = q.data
  return (
    <Sheet open onClose={onClose} title={m?.concepto || (q.isLoading ? 'Cargando…' : 'Movimiento')} description={m && `${mayuscula(fechaLarga(m.fecha))} de ${m.fecha.slice(0, 4)}`}>
      {q.isError ? <ErrorState error={q.error} onRetry={q.refetch} /> : m ? <Formulario key={m.id} m={m} onClose={onClose} onSaved={onSaved} /> : <Skeleton rows={6} />}
    </Sheet>
  )
}

function Formulario({ m, onClose, onSaved }) {
  const { toast } = useFeedback()
  const { nombre } = useCategories()
  const [categoria, setCategoria] = useState(m.categoria_id)
  const [tipo, setTipo] = useState(m.tipo)
  const [iguales, setIguales] = useState(false)
  const [regla, setRegla] = useState(false)
  const [patron, setPatron] = useState(m.concepto || '')
  const cambios = {}
  if (categoria !== m.categoria_id) cambios.categoria_id = categoria
  if (tipo !== m.tipo) cambios.tipo = tipo
  const cambio = Object.keys(cambios).length > 0
  // Aplicar a los iguales manda los dos valores: puede que este ya esté bien y los otros no.
  const paraTodos = { categoria_id: categoria, ...(tipo ? { tipo } : {}) }
  const hayTrabajo = cambio || iguales || (regla && categoria)
  const sugeridas = m.reglas.filter(r => r.categoria_id !== categoria)

  const guardar = useAction(async () => {
    // La regla primero: si no se puede crear, el movimiento tampoco cambia a medias.
    if (regla && categoria) await api('/reglas', { body: { pattern: patron, categoria_id: categoria } })
    return iguales ? await api('/movimientos', { method: 'PUT', body: { concepto: m.concepto, ...paraTodos } }) : cambio && await api(`/movimientos/${m.id}`, { method: 'PUT', body: cambios })
  }, {
    ok: r => (iguales ? `${numero(r.cambiados)} movimientos actualizados` : regla && !cambio ? 'Regla creada' : 'Movimiento guardado'),
    onSuccess: () => { onSaved?.(); onClose() },
  })
  useEffect(() => { if (!categoria) setRegla(false) }, [categoria])

  return (
    <form className="flex min-h-full flex-col gap-6" onSubmit={e => { e.preventDefault(); if (hayTrabajo) guardar.mutate(); else onClose() }}>
      <div>
        <Amount value={m.monto} currency={m.moneda} className="figure text-2xl" />
        <p className="mt-1 text-ink-2">{m.cuenta}{m.terminal !== m.cuenta && ` · ${m.terminal}`}</p>
        {m.es_aviso && <p className="mt-3 rounded-md bg-warn-soft px-3 py-2 text-sm">{ESTADO_AVISO[m.aviso_estado] || 'Aviso del banco.'}</p>}
      </div>

      <Field label="Categoría"><CategoryPicker value={categoria} onChange={setCategoria} /></Field>
      {sugeridas.length > 0 && (
        <div className="-mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-ink-3">Según tus reglas:</span>
          {sugeridas.slice(0, 3).map(r => <Button key={r.id} size="sm" onClick={() => setCategoria(r.categoria_id)} title={`Regla: "${r.pattern}"`}>{nombre(r.categoria_id)}</Button>)}
        </div>
      )}

      <div>
        <p className="mb-1.5 text-sm font-medium text-ink-2">Tipo</p>
        <Segmented size="sm" label="Tipo" value={tipo} onChange={setTipo} options={Object.entries(TIPOS).map(([value, label]) => ({ value, label }))} />
        {tipo === 'transferencia' && <p className="mt-1.5 text-sm text-ink-3">Entre cuentas propias o pago de tarjeta: no cuenta como gasto ni ingreso.</p>}
      </div>

      <div className="flex flex-col gap-3">
        {m.iguales > 0 && <Checkbox checked={iguales} onChange={e => setIguales(e.target.checked)} label={`Aplicar también a los otros ${numero(m.iguales)} con este concepto`} hint="Categoría y tipo, incluidos los que ya tienen otra." />}
        <Checkbox checked={regla} disabled={!categoria} onChange={e => setRegla(e.target.checked)} label="Usar siempre esta categoría" hint={categoria ? 'Crea una regla para los próximos que lleguen.' : 'Elige una categoría primero.'} />
        {regla && <Field label="Si el concepto contiene" className="ml-6.5" hint="Quita fechas o números para que coincida con más."><Input value={patron} onChange={e => setPatron(e.target.value)} minLength={2} required /></Field>}
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 border-t border-rule pt-4 text-sm">
        {m.beneficiario && <Dato k="Beneficiario">{m.beneficiario}</Dato>}
        {m.destino && m.destino !== m.concepto && <Dato k="Destino">{m.destino}</Dato>}
        {m.facturas.length > 0 && <Dato k="Paga">{m.facturas.map(f => <span key={f.id} className="block"><Link className="link" to={`/pagos?factura=${f.id}`}>{f.nombre}, {f.periodo}</Link></span>)}</Dato>}
        {m.aviso && <Dato k="Aviso">{fecha(m.aviso.fecha)} por {money(m.aviso.monto, m.aviso.moneda, 2)}{Math.abs(m.aviso.delta || 0) >= 0.01 && `, diferencia de ${money(m.aviso.delta, m.aviso.moneda, 2)}`}</Dato>}
        {m.archivo && <Dato k="Estado">{m.archivo.disponible ? <a className="link inline-flex items-center gap-1" href={urlArchivo(m.archivo.id)} target="_blank" rel="noreferrer">{m.archivo.nombre}<ExternalLink className="size-3.5" aria-hidden /></a> : <span className="wrap-anywhere">{m.archivo.nombre} (sin archivo guardado)</span>}</Dato>}
        {!m.es_aviso && <Dato k="Comprobantes"><Comprobantes m={m} /></Dato>}
        <Dato k="Id"><button type="button" className="num" title="Copiar" onClick={() => { navigator.clipboard?.writeText(String(m.id)); toast('Id copiado') }}>{m.id}</button></Dato>
      </dl>

      <div className="sticky -bottom-6 mt-auto -mb-6 flex justify-end gap-2 border-t border-rule bg-surface py-4">
        <Button onClick={onClose}>Cancelar</Button>
        <Button type="submit" variant="primary" loading={guardar.isPending} disabled={!hayTrabajo}>{iguales ? `Guardar en ${numero(m.iguales + 1)}` : 'Guardar'}</Button>
      </div>
    </form>
  )
}

/** Fotos o PDF que prueban el pago. Los de una factura registrada también se ven en Pagos. */
function Comprobantes({ m }) {
  const { confirm } = useFeedback()
  const { elegir, subiendo, campo } = useSubida({ ok: 'Comprobante guardado' })
  const quitar = useAction(id => api(`/documentos/${id}`, { method: 'DELETE' }), { ok: 'Comprobante eliminado' })
  const pedir = async d => { if (await confirm({ title: `Eliminar "${d.nombre}"`, body: 'El archivo se borra y no se puede recuperar.', action: 'Eliminar', danger: true })) quitar.mutate(d.id) }
  return (
    <>
      {campo}
      {m.documentos.map(d => (
        <span key={d.id} className="flex items-start justify-between gap-2">
          {d.disponible ? <a className="link min-w-0 wrap-anywhere" href={urlArchivo(d.id)} target="_blank" rel="noreferrer">{d.nombre}</a> : <span className="min-w-0 wrap-anywhere">{d.nombre} (el archivo ya no está)</span>}
          <button type="button" aria-label={`Eliminar ${d.nombre}`} className="shrink-0 rounded-sm p-0.5 text-ink-3 hover:text-ink" onClick={() => pedir(d)}><X className="size-4" aria-hidden /></button>
        </span>
      ))}
      <button type="button" className="link inline-flex items-center gap-1" disabled={subiendo} onClick={() => elegir({ tipo: 'comprobante', movimiento_id: m.id })}><Paperclip className="size-3.5" aria-hidden />{subiendo ? 'Subiendo…' : 'Adjuntar'}</button>
    </>
  )
}

const Dato = ({ k, children }) => <><dt className="text-ink-3">{k}</dt><dd className="min-w-0 wrap-anywhere">{children}</dd></>
