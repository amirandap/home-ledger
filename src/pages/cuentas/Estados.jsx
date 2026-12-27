import { Fragment } from 'react'
import { Link } from 'react-router-dom'
import { Check, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react'
import { cn } from '@/lib/cn'
import { fecha, fechaCorta, mesCorto, mesLargo, plural, sumarMeses } from '@/lib/format'
import { useApi } from '@/lib/queries'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import Button from '@/components/ui/Button'
import { Async, Empty } from '@/components/ui/Feedback'
import { Section } from '@/components/ui/Page'

const MESES = 12
const CELDA = {
  hay: { icono: Check, clase: 'text-good', texto: 'Está' },
  falta: { icono: X, clase: 'text-bad font-medium', texto: 'Falta' },
  atrasado: { icono: Clock, clase: 'text-warn font-medium', texto: 'Tarde' },
  espera: { icono: null, clase: 'text-ink-3', texto: 'Aún no llega' },
}
const estadoDe = id => `/cuentas?tab=estados&estado=${id}`

const nombreDe = (c, celda, mes) => {
  const m = `${c.nombre}, ${mesLargo(mes, true)}`
  if (celda.estado === 'hay') return `${m}: ${celda.archivos.length > 1 ? `${celda.archivos.length} archivos` : 'ver el estado'}${celda.corte ? `, corte del ${fecha(celda.corte)}` : ''}`
  return `${m}: ${celda.estado === 'espera' ? `llega cerca del ${fecha(celda.llega)}` : celda.estado === 'atrasado' ? `debió llegar el ${fecha(celda.llega)}, subirlo` : 'falta, subirlo'}`
}

/** Qué meses tienen su estado. El ancho manda: en el teléfono la celda es solo el icono. */
export default function Estados() {
  const { get, patch } = useUrlFilters()
  const hasta = get('hasta')
  const q = useApi('/estados', { hasta, meses: MESES }, { placeholderData: p => p })
  return (
    <Async query={q} rows={8}>
      {d => {
        if (!d.cuentas.length) return <Empty title="Todavía no hay estados de cuenta" action={<Button variant="primary" to="/cuentas?tab=subir">Subir un estado</Button>}>También llegan solos con los correos del banco.</Empty>
        const ultimo = d.meses[d.meses.length - 1]
        const pendientes = d.cuentas.flatMap(c => c.celdas.map((x, i) => x && (x.estado === 'falta' || x.estado === 'atrasado') && { c, mes: d.meses[i], ...x }).filter(Boolean))
        const mover = n => { const m = sumarMeses(ultimo, n); patch({ hasta: m >= d.hoy_mes ? null : m }) }
        return (
          <div className={cn('flex flex-col gap-10', q.isPlaceholderData && 'opacity-60 transition-opacity')}>
            {d.sin_ubicar.length > 0 && (
              <Section title={d.sin_ubicar.length === 1 ? 'Un estado sin ubicar' : `${d.sin_ubicar.length} estados sin ubicar`} note="No se reconoció su cuenta o su fecha.">
                <ul>
                  {d.sin_ubicar.map(e => {
                    const suelto = !e.cuenta_id && e.terminal && e.terminal !== 'Unknown'
                    return (
                      <li key={e.id} className="flex items-center justify-between gap-4 border-b border-rule py-2.5 last:border-0">
                        <span className="min-w-0"><Link to={estadoDe(e.id)} className="block truncate font-medium hover:underline">{e.nombre}</Link><span className="block text-sm text-ink-3">{e.cuenta_id ? 'Sin fecha' : suelto ? `${e.terminal} no está asignado a una cuenta` : 'Sin cuenta'}</span></span>
                        {suelto ? <Button size="sm" to="/cuentas?tab=terminales">Asignar</Button> : <Button size="sm" to={estadoDe(e.id)}>Corregir</Button>}
                      </li>
                    )
                  })}
                </ul>
              </Section>
            )}
            <Section title={!pendientes.length ? 'No falta ningún estado' : pendientes.length === 1 ? `Falta el de ${pendientes[0].c.nombre}, ${mesLargo(pendientes[0].mes)}` : `Faltan ${pendientes.length} estados de ${plural(new Set(pendientes.map(p => p.c.id)).size, 'cuenta', 'cuentas')}`}
              actions={
                <div className="-mr-2 flex items-center gap-1">
                  <Button size="sm" variant="ghost" icon={ChevronLeft} aria-label="Doce meses antes" disabled={!d.primero || d.meses[0] <= d.primero} onClick={() => mover(-MESES)} />
                  <span className="num text-sm text-ink-2">{mesCorto(d.meses[0])} {d.meses[0].slice(0, 4)} a {mesCorto(ultimo)} {ultimo.slice(0, 4)}</span>
                  <Button size="sm" variant="ghost" icon={ChevronRight} aria-label="Doce meses después" disabled={ultimo >= d.hoy_mes} onClick={() => mover(MESES)} />
                </div>
              }>
              <Matriz d={d} />
              <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-3">
                {Object.entries(CELDA).map(([k, v]) => <li key={k} className="flex items-center gap-1.5">{v.icono ? <v.icono className={cn('size-4', v.clase)} aria-hidden /> : <span className="num lg:hidden">·</span>}{v.icono ? v.texto : <><span className="lg:hidden">{v.texto}</span><span className="hidden lg:inline">La fecha es cuándo suele llegar</span></>}</li>)}
              </ul>
            </Section>
          </div>
        )
      }}
    </Async>
  )
}

function Matriz({ d }) {
  const actual = i => d.meses[i] === d.hoy_mes
  return (
    <table className="w-full table-fixed border-collapse">
      <caption className="sr-only">Estados de cuenta por cuenta y mes</caption>
      <colgroup><col className="hidden md:table-column md:w-48" />{d.meses.map(m => <col key={m} />)}</colgroup>
      <thead>
        <tr className="border-b border-ink/40 text-ink-2">
          <th scope="col" className="hidden py-2 text-left text-sm md:table-cell">Cuenta</th>
          {d.meses.map((m, i) => <th key={m} scope="col" className={cn('py-2 text-center text-xs font-medium md:text-sm', actual(i) && 'font-bold text-ink')}><abbr title={mesLargo(m, true)} className="no-underline"><span className="lg:hidden">{mesCorto(m)[0].toUpperCase()}</span><span className="hidden lg:inline">{mesCorto(m)}</span></abbr></th>)}
        </tr>
      </thead>
      <tbody>
        {d.cuentas.map(c => (
          <Fragment key={c.id}>
            <tr className="md:hidden"><th scope="rowgroup" colSpan={d.meses.length} className="pt-3 text-left text-base font-medium">{c.nombre}{!c.activa && <span className="font-normal text-ink-3"> (archivada)</span>}</th></tr>
            <tr className="border-b border-rule">
              <th scope="row" className="hidden py-0 pr-4 text-left text-base font-medium md:table-cell"><Link to={`/cuentas?${c.es_tarjeta ? 'tab=tarjetas&' : ''}cuenta=${c.id}`} className="block truncate hover:underline">{c.nombre}</Link>{!c.activa && <span className="block text-sm font-normal text-ink-3">Archivada</span>}</th>
              {c.celdas.map((x, i) => <td key={d.meses[i]} className={cn('p-0 text-center', actual(i) && 'bg-sunken')}><Celda c={c} x={x} mes={d.meses[i]} /></td>)}
            </tr>
          </Fragment>
        ))}
      </tbody>
    </table>
  )
}

function Celda({ c, x, mes }) {
  if (!x) return null
  const { icono: Icono, clase, texto } = CELDA[x.estado]
  const dentro = (
    <>
      {Icono && <Icono className="size-4 shrink-0" aria-hidden />}
      {x.estado === 'espera' && <><span aria-hidden className="lg:hidden">·</span><span aria-hidden className="num hidden text-sm lg:inline">{fechaCorta(x.llega)}</span></>}
      {(x.estado === 'falta' || x.estado === 'atrasado') && <span aria-hidden className="hidden text-sm xl:inline">{texto}</span>}
      {x.estado === 'hay' && x.archivos.length > 1 && <span aria-hidden className="num hidden text-xs text-ink-3 lg:inline">{x.archivos.length}</span>}
    </>
  )
  const base = cn('flex h-11 items-center justify-center gap-1', clase)
  if (x.estado === 'espera') return <span className={base} title={nombreDe(c, x, mes)}><span className="sr-only">{nombreDe(c, x, mes)}</span>{dentro}</span>
  return <Link to={x.estado === 'hay' ? estadoDe(x.principal) : '/cuentas?tab=subir'} aria-label={nombreDe(c, x, mes)} title={nombreDe(c, x, mes)} className={cn(base, 'rounded-sm hover:bg-sunken')}>{dentro}</Link>
}
