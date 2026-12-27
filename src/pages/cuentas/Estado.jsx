import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, ExternalLink, FileText, Pencil, Trash2 } from 'lucide-react'
import { api, urlArchivo } from '@/lib/api'
import { cn } from '@/lib/cn'
import { fecha, mayuscula, mesCorto, mesLargo, money, plural } from '@/lib/format'
import { useAction, useApi } from '@/lib/queries'
import FilterBreadcrumb from '@/components/FilterBreadcrumb'
import TransactionsTable from '@/components/TransactionsTable'
import Button from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Async, Empty } from '@/components/ui/Feedback'
import { Checkbox } from '@/components/ui/Field'
import { Figure, Figures, PageHeader, Section } from '@/components/ui/Page'
import Status from '@/components/ui/Status'
import EstadoSheet from './EstadoSheet'

const VOLVER = '/cuentas?tab=estados'
const estadoDe = id => `${VOLVER}&estado=${id}`
const SE_VE = /^(pdf|png|jpe?g|webp|gif)$/
const FACTURA = { pagada: ['good', 'Pagada'], parcial: ['wait', 'Pagada en parte'], vencida: ['bad', 'Vencida'], pendiente: ['wait', 'Por pagar'], saltada: ['idle', 'Saltada'] }

export default function Estado({ id }) {
  const q = useApi(`/estados/${id}`)
  return (
    <>
      {q.isError && <FilterBreadcrumb items={[{ label: 'Cuentas', to: '/cuentas' }, { label: 'Estados', to: VOLVER }, { label: 'Estado' }]} />}
      <Async query={q} rows={8}>{e => <Detalle key={e.id} e={e} />}</Async>
    </>
  )
}

function Detalle({ e }) {
  const [hoja, setHoja] = useState(null)
  const [visor, setVisor] = useState(false)
  const seVe = SE_VE.test(e.archivo)
  const mes = e.mes ? mesLargo(e.mes, true) : 'sin fecha'
  const periodo = e.desde && e.hasta ? `Del ${fecha(e.desde)} al ${fecha(e.hasta)}` : 'Período sin leer'
  const faltan = [!e.cuenta_id && 'la cuenta', !e.corte && e.es_tarjeta && 'el corte', e.es_tarjeta && e.balance_dop === null && e.balance_usd === null && 'el balance', e.es_tarjeta && !e.vence && 'el vencimiento'].filter(Boolean)
  const totales = m => e.totales.find(t => t.moneda === m)
  const dop = totales('DOP')
  const usd = totales('USD')
  const doble = (a, b) => ({ value: a || !b ? money(a || 0, 'DOP', 2) : money(b, 'USD', 2), note: a && b ? `más ${money(b, 'USD', 2)}` : undefined })
  const [tono, palabra] = FACTURA[e.factura?.estado] || ['idle', e.factura?.estado]

  return (
    <div>
      <FilterBreadcrumb items={[{ label: 'Cuentas', to: '/cuentas' }, { label: 'Estados', to: VOLVER }, { label: `${e.cuenta}, ${mes}` }]} />
      <PageHeader title={`${e.cuenta}, ${mes}`} lead={[periodo, e.corte && e.corte !== e.hasta && `corte del ${fecha(e.corte)}`].filter(Boolean).join(' · ')}
        actions={<>
          {seVe && <span className="hidden md:inline"><Button icon={FileText} aria-expanded={visor} onClick={() => setVisor(v => !v)}>{visor ? 'Ocultar archivo' : 'Ver archivo'}</Button></span>}
          {e.archivo && <a href={urlArchivo(e.id)} target="_blank" rel="noreferrer" className={cn('link order-last inline-flex h-10 items-center gap-1.5 md:order-none', seVe && 'md:hidden')}>{seVe ? 'Abrir archivo' : `Descargar ${e.archivo.toUpperCase()}`}</a>}
          <Button icon={Pencil} onClick={() => setHoja('editar')}>Corregir</Button>
          <Button variant="ghost" icon={Trash2} aria-label="Borrar estado" onClick={() => setHoja('borrar')} />
        </>} />
      {faltan.length > 0 && <p className="-mt-2 mb-6"><Status tone="warn">No se leyó {faltan.join(', ').replace(/, ([^,]+)$/, ' ni $1')}</Status></p>}

      <Figures className="mb-8 md:max-lg:grid-cols-2">
        {e.es_tarjeta ? <>
          <Figure label="Balance al corte" {...(e.balance_dop === null && e.balance_usd === null ? { value: '—' } : doble(e.balance_dop, e.balance_usd))} />
          <Figure label="Pago mínimo" {...(e.minimo_dop === null && e.minimo_usd === null ? { value: '—' } : doble(e.minimo_dop, e.minimo_usd))} />
          <Figure label="Vence" value={e.vence ? fecha(e.vence) : '—'} note={e.factura ? <Link to={`/pagos?factura=${e.factura.id}`} className="inline-flex items-center gap-2"><Status tone={tono}>{palabra}</Status><span className="link">Ver pago</span></Link> : 'Sin factura en Pagos'} />
        </> : <>
          <Figure label="Entró" {...doble(dop?.entra, usd?.entra)} />
          <Figure label="Salió" {...doble(dop?.sale, usd?.sale)} />
        </>}
        <Figure label="Movimientos" value={plural(e.movimientos, 'línea', 'líneas')} note={e.leidas && e.leidas !== e.movimientos ? `El archivo traía ${e.leidas}` : e.avisos ? `Confirmó ${plural(e.avisos, 'aviso', 'avisos')}` : undefined} />
      </Figures>

      {visor && (
        <div className="mb-10">
          <iframe title={e.nombre} src={urlArchivo(e.id)} className="h-[75vh] w-full border border-rule bg-sunken" />
          <a href={urlArchivo(e.id)} target="_blank" rel="noreferrer" className="link mt-2 inline-flex items-center gap-1.5 text-sm"><ExternalLink className="size-3.5" aria-hidden />Abrir en otra pestaña</a>
        </div>
      )}

      <Section title="Movimientos"
        actions={<span className="flex items-center gap-1">
          {e.anterior && <Button size="sm" variant="ghost" icon={ChevronLeft} to={estadoDe(e.anterior.id)} aria-label={`Estado anterior, ${mesLargo(e.anterior.mes, true)}`}>{mayuscula(mesCorto(e.anterior.mes))}</Button>}
          {e.siguiente && <Button size="sm" variant="ghost" to={estadoDe(e.siguiente.id)} aria-label={`Estado siguiente, ${mesLargo(e.siguiente.mes, true)}`}>{mayuscula(mesCorto(e.siguiente.mes))}<ChevronRight className="size-4" aria-hidden /></Button>}
        </span>}>
        <TransactionsTable filters={{ archivo: e.id }} empty={<Empty title="Este archivo no dejó movimientos">Puede que sus líneas ya estuvieran por otro archivo del mismo mes.</Empty>} />
      </Section>
      <p className="mt-6 text-sm wrap-anywhere text-ink-3">
        {e.nombre}{e.archivo ? '.' : <>. No se guardó el archivo original: <Link className="link" to="/cuentas?tab=subir">súbelo</Link> para verlo aquí.</>}
        {e.mismo_mes.length > 0 && <> Del mismo mes también está {e.mismo_mes.map((x, i) => <span key={x.id}>{i > 0 && ', '}<Link className="link" to={estadoDe(x.id)}>{x.nombre}</Link></span>)}.</>}
      </p>
      {hoja === 'editar' && <EstadoSheet id={e.id} onClose={() => setHoja(null)} />}
      {hoja === 'borrar' && <Borrar e={e} onClose={() => setHoja(null)} />}
    </div>
  )
}

function Borrar({ e, onClose }) {
  const ir = useNavigate()
  const [todo, setTodo] = useState(e.movimientos > 0)
  const borrar = useAction(() => api(`/estados/${e.id}`, { method: 'DELETE', params: { movimientos: todo ? 1 : null } }), {
    ok: d => (d.movimientos ? `Estado borrado con ${plural(d.movimientos, 'movimiento', 'movimientos')}` : 'Estado borrado'), onSuccess: () => ir(VOLVER),
  })
  const seVa = e.factura && !e.factura.pagos && !e.mismo_mes.length && e.factura.estado !== 'pagada' && e.factura.estado !== 'saltada'
  const efectos = [
    todo && e.avisos > 0 && `${plural(e.avisos, 'aviso que había confirmado vuelve', 'avisos que había confirmado vuelven')} a quedar por confirmar.`,
    e.factura && (seVa ? `La factura de ${mesLargo(e.mes)} se borra de Pagos.` : 'Su factura se queda en Pagos.'),
    'Si el correo o el archivo llega otra vez, se importa de nuevo.',
  ].filter(Boolean)
  return (
    <Dialog open onClose={onClose} title={`Borrar ${e.cuenta}, ${e.mes ? mesLargo(e.mes, true) : 'sin fecha'}`}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="danger" loading={borrar.isPending} onClick={() => borrar.mutate()}>{todo ? `Borrar todo` : 'Borrar solo el estado'}</Button></>}>
      {e.movimientos > 0 && <Checkbox checked={todo} onChange={x => setTodo(x.target.checked)} label={`Borrar también sus ${plural(e.movimientos, 'movimiento', 'movimientos')}`}
        hint={todo ? 'Salen de tus gastos, saldos y reportes. No se puede deshacer.' : 'Se quedan sueltos y siguen contando en gastos y saldos.'} />}
      <ul className="mt-4 list-disc pl-5 text-ink-2">{efectos.map(t => <li key={t}>{t}</li>)}</ul>
    </Dialog>
  )
}
