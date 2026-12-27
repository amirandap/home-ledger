import { useMemo } from 'react'
import { mayuscula, money } from '@/lib/format'
import { useApi } from '@/lib/queries'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import { Sparkline } from '@/components/charts/LineChart'
import DataTable from '@/components/DataTable'
import { Async, Empty } from '@/components/ui/Feedback'
import { Section } from '@/components/ui/Page'
import Detalle, { useDetalle } from './Detalle'
import { parte, SIN_DETALLE, textoAnterior, textoPeriodo } from './periodo'

export default function Categorias({ periodo: { desde, hasta } }) {
  const { buildTo, patch } = useUrlFilters()
  const abierto = useDetalle()
  const q = useApi('/finanzas/rubros', { desde, hasta }, { enabled: !abierto, placeholderData: p => p })
  if (abierto) return <Detalle migas={[{ label: 'Categorías', to: buildTo(SIN_DETALLE) }]} desde={desde} hasta={hasta} />
  return (
    <Async query={q} rows={12}>
      {d => (d.rubros.length ? (
        <Section title={`Gastaste ${money(d.total)}`}>
          <Lead d={d} />
          <Tabla d={d} onAbrir={r => patch({ rubro: r.rubro_id ?? 'ninguna' })} />
        </Section>
      ) : <Empty title="No hay gastos en este período">Elige otro período.</Empty>)}
    </Async>
  )
}

const lista = rs => rs.map(r => `${r.nombre} (${money(Math.abs(r.cambio))})`).join(' y ')

function Lead({ d }) {
  const alMes = d.desde !== d.hasta && d.al_mes !== null && `, ${money(d.al_mes)} al mes`
  const pendiente = d.por_confirmar > 0 && ` Hay ${money(d.por_confirmar)} más por confirmar${d.anterior ? ', que sí cuentan en el cambio' : ''}.`
  if (!d.anterior) return <p className="mb-4 max-w-prose text-ink-2">{mayuscula(textoPeriodo(d.desde, d.hasta))}{alMes}. No hay datos del período anterior para comparar.{pendiente}</p>
  const suben = d.rubros.filter(r => r.cambio > 0).sort((a, b) => b.cambio - a.cambio).slice(0, 2)
  const bajan = d.rubros.filter(r => r.cambio < 0).sort((a, b) => a.cambio - b.cambio).slice(0, 2)
  return (
    <p className="mb-4 max-w-prose text-ink-2">
      {mayuscula(textoPeriodo(d.desde, d.hasta))}{alMes}. Contra {textoAnterior(d.anterior)}, {money(Math.abs(d.cambio))} {d.cambio >= 0 ? 'más' : 'menos'}.
      {suben.length > 0 && ` Lo que más subió: ${lista(suben)}.`}{bajan.length > 0 && ` Lo que más bajó: ${lista(bajan)}.`}{pendiente}
    </p>
  )
}

function Tabla({ d, onAbrir }) {
  const columnas = useMemo(() => {
    const derecha = { sortDescFirst: true, meta: { align: 'right' } }
    return [
      { id: 'nombre', header: 'Categoría', accessorKey: 'nombre', meta: { mobile: 'title' }, cell: c => <span className="inline-flex items-center gap-2"><span className="size-2 shrink-0 rounded-full" style={{ background: c.row.original.color || 'var(--series-rest)' }} aria-hidden />{c.getValue()}</span> },
      { id: 'serie', header: '12 meses', enableSorting: false, accessorFn: r => r.serie.length, meta: { mobile: 'hide' }, cell: c => <Sparkline values={c.row.original.serie.slice(-12)} width={120} /> },
      { id: 'pct', header: 'Parte', accessorKey: 'pct', ...derecha, cell: c => <span className="num">{parte(c.getValue())}</span> },
      d.desde !== d.hasta && d.al_mes !== null && { id: 'al_mes', header: 'Al mes', accessorKey: 'al_mes', ...derecha, cell: c => <span className="num"><span className="fila-tabla:hidden">al mes </span>{money(c.getValue())}</span> },
      d.anterior && {
        id: 'cambio', header: 'Cambio', accessorKey: 'cambio', ...derecha,
        cell: c => (Math.abs(c.getValue()) < 1 ? <span className="text-ink-3">igual</span> : <span className="num">{c.getValue() > 0 ? '+' : ''}{money(c.getValue())}<span className="fila-tabla:hidden"> que antes</span></span>),
      },
      d.por_confirmar > 0 && { id: 'por_confirmar', header: 'Por confirmar', accessorKey: 'por_confirmar', ...derecha, meta: { align: 'right', mobile: 'hide' }, cell: c => <span className="num text-ink-3">{c.getValue() ? money(c.getValue()) : ''}</span> },
      { id: 'total', header: 'Gasto', accessorKey: 'total', ...derecha, meta: { align: 'right', mobile: 'value' }, cell: c => <span className="num font-medium">{money(c.getValue())}</span> },
    ].filter(Boolean)
  }, [d])
  return <DataTable label="Gasto por categoría" data={d.rubros} columns={columnas} getRowId={r => String(r.rubro_id)} initialSort={[{ id: 'total', desc: true }]} pageSize={100} onRowClick={onAbrir} />
}
