import { useState } from 'react'
import { Link } from 'react-router-dom'
import { bimoneda, diaNumero, enDias, fechaCorta, mesLargo, money, plural } from '@/lib/format'
import { cn } from '@/lib/cn'
import { useApi } from '@/lib/queries'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import { TwoCurrency } from '@/components/ui/Amount'
import Button from '@/components/ui/Button'
import { Async, Empty } from '@/components/ui/Feedback'
import { Select } from '@/components/ui/Field'
import { Figure, Figures, Section } from '@/components/ui/Page'
import { abrirFactura, BotonPagada, cuantos, Dia, useMarcar } from './comun'

const ESTADOS = [
  { value: '', label: 'Todos' }, { value: 'vencida', label: 'Vencidos' }, { value: 'por_confirmar', label: 'Por confirmar' },
  { value: 'pendiente', label: 'Por vencer' }, { value: 'pagada', label: 'Pagados' },
]
const PAGADAS_A_LA_VISTA = 8

export default function Agenda({ onNueva }) {
  const { get, patch } = useUrlFilters()
  const pedido = get('estado', '')
  const estado = ESTADOS.some(e => e.value === pedido) ? pedido : ''
  // Quien viene a ver lo vencido quiere verlo todo, no solo lo reciente.
  const q = useApi('/facturas', { todas: estado === 'vencida' || get('todas') ? 1 : null }, { placeholderData: p => p })
  return (
    <Async query={q} rows={10}>
      {d => {
        const lista = d.periodos.filter(p => !estado || p.estado === estado)
        const filtro = <span className="w-40"><Select size="sm" aria-label="Estado" value={estado} onChange={e => patch({ estado: e.target.value })} options={ESTADOS} /></span>
        return (
          <>
            <Resumen d={d} />
            <div className={cn('grid gap-x-12 gap-y-10', !estado && 'lg:grid-cols-[minmax(0,1fr)_21rem]')}>
              {estado === 'pagada' ? <Pagadas d={d} actions={filtro} completa /> : (
                <Section title="Por pagar y cobrar" actions={filtro}>
                  {lista.length ? agrupar(lista, d.hoy).map(g => <Grupo key={g.titulo} {...g} mas={g.mal && d.antiguas > 0 && <Button size="sm" variant="ghost" className="mt-1 -ml-2.5" onClick={() => patch({ todas: 1 })}>Mostrar {plural(d.antiguas, 'más antiguo', 'más antiguos')}</Button>} />) : <Vacio estado={estado} hasta={d.hasta} onNueva={onNueva} onTodo={() => patch({ estado: null })} />}
                </Section>
              )}
              {!estado && <Pagadas d={d} />}
            </div>
          </>
        )
      }}
    </Async>
  )
}

function Resumen({ d }) {
  const { vencido, por_pagar: pagar, por_cobrar: cobrar, pagado } = d.totales
  const cifra = t => (t.dop || !t.usd ? money(t.dop) : money(t.usd, 'USD', 2))
  const nota = t => [t.dop > 0 && t.usd > 0 && `más ${money(t.usd, 'USD', 2)}`, cuantos(t.n), t.sin_monto > 0 && `${t.sin_monto} sin monto`].filter(Boolean).join(' · ')
  return (
    <Figures className="mb-10">
      <Figure label={`Por pagar hasta el ${fechaCorta(d.hasta)}`} value={cifra(pagar)} note={nota(pagar)} />
      <Figure label="De eso, vencido" value={cifra(vencido)} note={vencido.n ? nota(vencido) + (d.antiguas ? `, y ${plural(d.antiguas, 'más antigua', 'más antiguas')}` : '') : 'Estás al día'} tone={vencido.n ? 'bad' : undefined} />
      <Figure label={`Pagado en ${mesLargo(d.mes)}`} value={cifra(pagado)} note={nota(pagado)} />
      <Figure label="Por cobrar" value={cifra(cobrar)} note={plural(cobrar.n, 'ingreso', 'ingresos')} />
    </Figures>
  )
}

function sumarDias(iso, n) {
  const f = new Date(`${iso}T00:00:00Z`)
  f.setUTCDate(f.getUTCDate() + n)
  return f.toISOString().slice(0, 10)
}

const semana = (de, a) => `Del ${de.slice(0, 7) === a.slice(0, 7) ? diaNumero(de) : fechaCorta(de)} al ${fechaCorta(a)}`

/** Vencidos, débitos por ver y después una semana por grupo, de lunes a domingo. */
function agrupar(lista, hoy) {
  const lunes = sumarDias(hoy, -((new Date(`${hoy}T00:00:00Z`).getUTCDay() + 6) % 7))
  const grupos = new Map()
  const poner = (titulo, p, mal) => grupos.set(titulo, { titulo, mal, items: [...(grupos.get(titulo)?.items || []), p] })
  for (const p of lista.filter(x => x.estado === 'vencida')) poner('Vencidos', p, true)
  for (const p of lista.filter(x => x.estado === 'por_confirmar')) poner('Se debitan solos, falta ver el cargo', p)
  for (const p of lista.filter(x => x.estado === 'pendiente')) {
    let desde = lunes
    while (sumarDias(desde, 6) < p.vence) desde = sumarDias(desde, 7)
    poner(desde === lunes ? 'Esta semana' : desde === sumarDias(lunes, 7) ? 'Próxima semana' : semana(desde, sumarDias(desde, 6)), p)
  }
  return [...grupos.values()]
}

function Grupo({ titulo, mal, items, mas }) {
  const marcar = useMarcar()
  const salen = items.filter(p => p.sentido === 'sale')
  const total = { dop: salen.reduce((s, p) => s + p.dop.saldo, 0), usd: salen.reduce((s, p) => s + p.usd.saldo, 0) }
  return (
    <div className="mb-6 last:mb-2">
      <div className="flex items-baseline justify-between gap-4 py-1 text-sm">
        <h3 className={mal ? 'text-bad' : 'text-ink-2'}>{titulo}</h3>
        {salen.length > 1 && <span className="num text-ink-2">{bimoneda(total)}</span>}
      </div>
      <ul>{items.map(p => <Fila key={p.id ?? `${p.plantilla_id}-${p.periodo}`} p={p} marcar={marcar} />)}</ul>
      {mas}
    </div>
  )
}

function Fila({ p, marcar }) {
  const minimo = p.clase === 'tarjeta' && (p.dop.minimo || p.usd.minimo) ? `Mínimo ${bimoneda({ dop: p.dop.minimo, usd: p.usd.minimo })}` : null
  const notas = [['vencida', 'por_confirmar'].includes(p.estado) && enDias(p.dias), p.automatica && 'Débito automático', p.estimada && 'Previsto', p.monto_estimado && !p.estimada && 'Monto estimado',
    p.parcial && `Abonado ${bimoneda({ dop: p.dop.pagado, usd: p.usd.pagado })}`, minimo, p.sin_monto && 'Falta el monto'].filter(Boolean)
  return (
    <li className="grid grid-cols-[3.25rem_minmax(0,1fr)_auto] items-center gap-x-4 border-b border-rule py-2.5 last:border-0 sm:grid-cols-[3.25rem_minmax(0,1fr)_auto_6.75rem]">
      <Dia iso={p.vence} />
      <span className="min-w-0">
        <Link to={abrirFactura(p)} className="font-medium hover:underline">{p.nombre}</Link>
        {notas.length > 0 && <span className="block text-sm text-ink-3">{notas.join(' · ')}</span>}
      </span>
      {p.sin_monto ? <span className="text-ink-3">Sin monto</span> : <TwoCurrency dop={p.dop.saldo} usd={p.usd.saldo} className={cn('font-medium', p.sentido === 'entra' && 'text-good')} />}
      {p.id && <BotonPagada p={p} marcar={marcar} className="col-start-2 mt-2 w-fit sm:col-start-auto sm:mt-0 sm:justify-self-end" />}
    </li>
  )
}

function Pagadas({ d, completa, actions }) {
  const [todas, setTodas] = useState(completa)
  const lista = todas ? d.pagadas : d.pagadas.slice(0, PAGADAS_A_LA_VISTA)
  return (
    <Section title={`${d.pagadas.some(p => p.sentido === 'entra') ? 'Pagado y cobrado' : 'Pagado'} en ${mesLargo(d.mes)}`} actions={actions}>
      {!lista.length && <p className="py-2 text-ink-2">Todavía nada.</p>}
      <ul>
        {lista.map(p => (
          <li key={p.id} className="flex items-start justify-between gap-4 border-b border-rule py-2.5 last:border-0">
            <span className="min-w-0">
              <Link to={abrirFactura(p)} className="font-medium hover:underline">{p.nombre}</Link>
              <span className="block text-sm text-ink-3">{[p.sentido === 'entra' && 'Cobrado', fechaCorta(p.pagada_el || p.vence), !p.pagos.length && 'marcada a mano'].filter(Boolean).join(' · ')}</span>
            </span>
            <TwoCurrency dop={p.dop.total} usd={p.usd.total} className={p.sentido === 'entra' ? 'text-good' : undefined} />
          </li>
        ))}
      </ul>
      {!completa && d.pagadas.length > PAGADAS_A_LA_VISTA && <Button size="sm" variant="ghost" className="mt-2 -ml-2.5" onClick={() => setTodas(t => !t)}>{todas ? 'Mostrar menos' : `Mostrar ${d.pagadas.length - PAGADAS_A_LA_VISTA} más`}</Button>}
    </Section>
  )
}

function Vacio({ estado, hasta, onNueva, onTodo }) {
  if (estado === 'vencida') return <Empty title="No hay nada vencido" action={<Button onClick={onTodo}>Ver todo</Button>} />
  if (estado) return <Empty title="No hay nada con ese estado" action={<Button onClick={onTodo}>Ver todo</Button>} />
  return <Empty title={`Nada por pagar hasta el ${fechaCorta(hasta)}`} action={<Button onClick={onNueva}>Agregar un pago recurrente</Button>}>Registra una vez lo que se repite y aparece aquí en su fecha.</Empty>
}
