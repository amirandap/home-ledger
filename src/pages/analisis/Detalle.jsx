import { cn } from '@/lib/cn'
import { mayuscula, mesCorto, mesHoy, mesLargo, money, plural } from '@/lib/format'
import { useApi, useCategories } from '@/lib/queries'
import { useTab } from '@/components/ui/Page'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import BarList from '@/components/charts/BarList'
import ChartFrame, { BubbleRow } from '@/components/charts/ChartFrame'
import ColumnChart from '@/components/charts/ColumnChart'
import DrilldownPanel from '@/components/DrilldownPanel'
import { Async } from '@/components/ui/Feedback'
import { Figure, Figures, Section } from '@/components/ui/Page'
import { parte, textoAnterior, textoPeriodo } from './periodo'

const CLAVES = ['rubro', 'sub', 'comercio', 'ingreso']
const TABLA = { orden: null, dir: null, desde_fila: null }

/** ¿Hay un detalle abierto en la URL? */
export function useDetalle() {
  const { get } = useUrlFilters()
  return CLAVES.some(k => get(k))
}

/**
 * Los niveles debajo de cualquier lista de Análisis, hasta los movimientos:
 *   ?rubro=5              la categoría por dentro
 *   ?rubro=5&sub=567      una subcategoría ('directa': lo que no tiene)
 *   ?comercio=X           un comercio, dentro de la categoría si también está ?rubro
 *   ?ingreso=366          de dónde entró
 * `migas` son los niveles de arriba; `max`, el tope de monto si la lista era de compras chicas.
 */
export default function Detalle({ migas, desde, hasta, max }) {
  const { get, buildTo } = useUrlFilters()
  const { nombre } = useCategories()
  const [rubro, sub, comercio, ingreso] = CLAVES.map(k => get(k))
  const nombreDe = id => (id === 'ninguna' ? 'Sin categoría' : nombre(id)?.split(' / ').pop() || 'Categoría')
  const base = { desde, hasta }

  if (ingreso) return <DrilldownPanel crumbs={[...migas, { label: `Ingresos: ${nombreDe(ingreso)}` }]} filters={{ ...base, categoria: ingreso, tipo: 'ingreso,nomina' }} />
  const delRubro = rubro && { label: nombreDe(rubro), to: buildTo({ sub: null, comercio: null, ...TABLA }) }
  if (comercio) return <DrilldownPanel crumbs={[...migas, delRubro, { label: comercio }]} filters={{ ...base, comercio, categoria: rubro, max, tipo: 'gasto' }} />
  if (sub) return <DrilldownPanel crumbs={[...migas, delRubro, { label: sub === 'directa' ? 'Sin subcategoría' : nombreDe(sub) }]} filters={{ ...base, categoria: sub === 'directa' ? rubro : sub, exacta: 1, tipo: 'gasto' }} />
  return (
    <DrilldownPanel crumbs={[...migas, delRubro]} filters={{ ...base, categoria: rubro, tipo: 'gasto' }}>
      <Rubro id={rubro} desde={desde} hasta={hasta} />
    </DrilldownPanel>
  )
}

function Rubro({ id, desde, hasta }) {
  const { patch, buildTo } = useUrlFilters()
  const enMeses = useTab([{ key: 'meses' }, { key: 'categorias' }, { key: 'habitos' }]) === 'meses'
  const q = useApi(`/finanzas/rubros/${id}`, { desde, hasta }, { placeholderData: p => p })
  return (
    <Async query={q} rows={8}>
      {d => {
        const datos = d.meses.map((mes, i) => ({ mes, total: d.serie[i] }))
        const n = d.meses.filter(m => m >= desde && m <= hasta).length
        const cambio = d.cambio === null ? null : `${money(Math.abs(d.cambio))} ${d.cambio >= 0 ? 'más' : 'menos'}`
        return (
          <div className="mt-2 mb-10 flex flex-col gap-10">
            <Figures>
              <Figure label={mayuscula(textoPeriodo(desde, hasta))} value={money(d.total)} note={d.por_confirmar > 0 ? `más ${money(d.por_confirmar)} por confirmar` : plural(d.n, 'movimiento', 'movimientos')} />
              {n > 1 && d.al_mes !== null && <Figure label="Al mes" value={money(d.al_mes)} note={`promedio de ${plural(d.meses_cerrados, 'mes cerrado', 'meses cerrados')}`} />}
              <Figure label="De todo el gasto" value={parte(d.pct)} />
              {cambio && <Figure label={`Contra ${textoAnterior(d.anterior_periodo)}`} value={cambio} note={d.por_confirmar > 0 ? 'contando lo por confirmar' : `antes ${money(d.anterior)}`} />}
            </Figures>
            <ChartFrame label={`Gasto en ${d.nombre} por mes`} table={{ head: ['Mes', 'Gasto'], rows: datos.map(x => [mayuscula(mesLargo(x.mes, true)), money(x.total)]) }}>
              <ColumnChart data={datos} series={[{ key: 'total', color: 'var(--series-1)' }]} height={210} label={`Gasto en ${d.nombre} por mes`} xLabel={x => mesCorto(x.mes)}
                partial={x => x.mes === mesHoy()} selected={n === 1 ? d.meses.indexOf(desde) : undefined} onSelect={x => patch(enMeses ? { mes: x.mes, ...TABLA } : { desde: x.mes, hasta: x.mes, ...TABLA })}
                tip={x => <><p className="mb-1 font-semibold">{mayuscula(mesLargo(x.mes, true))}</p><BubbleRow label={d.nombre} value={money(x.total)} /></>} />
            </ChartFrame>
            {(d.subs.length > 0 || d.comercios.length > 1) && (
              <div className={cn('grid gap-x-12 gap-y-10', d.subs.length > 0 && d.comercios.length > 1 && 'lg:grid-cols-2')}>
                {d.subs.length > 0 && (
                  <Section title="Subcategorías">
                    <BarList items={d.subs.map(s => ({ key: s.categoria_id ?? 'directa', label: s.nombre, value: s.total, to: buildTo({ sub: s.categoria_id ?? 'directa', ...TABLA }), note: s.cambio ? `${money(Math.abs(s.cambio))} ${s.cambio > 0 ? 'más' : 'menos'} que antes` : null }))} />
                  </Section>
                )}
                {d.comercios.length > 1 && (
                  <Section title="Comercios">
                    <BarList items={d.comercios.map(c => ({ key: c.comercio, label: c.comercio, value: c.total, note: c.n > 1 ? `${c.n} veces, ${money(c.total / c.n)} en promedio` : null, to: buildTo({ comercio: c.comercio, ...TABLA }) }))} />
                  </Section>
                )}
              </div>
            )}
            <h2 className="-mb-8 border-t-2 border-ink pt-2.5 text-lg">Movimientos</h2>
          </div>
        )
      }}
    </Async>
  )
}
