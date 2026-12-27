import { useMemo } from 'react'
import { mayuscula, mesCorto, mesLargo, money, pct, plural } from '@/lib/format'
import { useApi } from '@/lib/queries'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import ChartFrame, { BubbleRow } from '@/components/charts/ChartFrame'
import ColumnChart from '@/components/charts/ColumnChart'
import DataTable from '@/components/DataTable'
import { Async, Empty } from '@/components/ui/Feedback'
import { Figure, Figures, Section } from '@/components/ui/Page'
import Mes from './Mes'
import { useMesUrl } from './periodo'

const SERIES = [{ key: 'ingreso', label: 'Entró', color: 'var(--series-1)' }, { key: 'gasto', label: 'Salió', color: 'var(--series-2)' }]

export default function Meses({ periodo }) {
  const mes = useMesUrl('mes') || (periodo.desde === periodo.hasta ? periodo.desde : null)
  return mes ? <Mes mes={mes} periodo={periodo} /> : <Lista periodo={periodo} />
}

function titular({ n, neto, ahorro_pct: ahorro }) {
  if (!n) return 'Todavía no hay un mes cerrado en este período'
  if (neto < 0) return `Gastas ${money(-neto / n)} más de lo que entra cada mes`
  return ahorro === null ? 'No entró dinero en este período' : `Te queda el ${pct(ahorro)} de lo que entra`
}

function Lista({ periodo: { desde, hasta } }) {
  const q = useApi('/finanzas/serie', { desde, hasta }, { placeholderData: p => p })
  const { patch } = useUrlFilters()
  const abrir = m => patch({ mes: m.mes })
  return (
    <Async query={q} rows={10}>
      {d => {
        const c = d.completos
        const curso = d.meses.find(m => m.parcial)
        const conDatos = d.meses.filter(m => m.ingreso || m.gasto || m.por_confirmar)
        if (!conDatos.length) return <Empty title="No hay movimientos en este período">Elige otro período o sube un estado de cuenta en Cuentas.</Empty>
        const enRojo = d.meses.filter(m => !m.parcial && m.neto < 0).length
        return (
          <div className="flex flex-col gap-10">
            <Section title={titular(c)}>
              {c.n > 0 && (
                <Figures className="mt-2 mb-6">
                  <Figure label="Entra al mes" value={money(c.ingreso / c.n)} note={`promedio de ${plural(c.n, 'mes cerrado', 'meses cerrados')}`} />
                  <Figure label="Sale al mes" value={money(c.gasto / c.n)} />
                  <Figure label="Queda al mes" value={money(c.neto / c.n)} tone={c.neto < 0 ? 'bad' : undefined} />
                  <Figure label="Meses en rojo" value={`${enRojo} de ${c.n}`} />
                </Figures>
              )}
              <ChartFrame label="Lo que entró y lo que salió cada mes" legend={SERIES}
                table={{ head: ['Mes', 'Entró', 'Salió', 'Quedó'], rows: d.meses.map(m => [mayuscula(mesLargo(m.mes, true)), money(m.ingreso), money(m.gasto), money(m.neto)]) }}>
                <ColumnChart data={d.meses} series={SERIES} height={270} partial={m => m.parcial} onSelect={abrir} xLabel={(m, i) => (i === 0 || m.mes.endsWith('-01') ? `${mesCorto(m.mes)} ${m.mes.slice(2, 4)}` : mesCorto(m.mes))}
                  label={`Lo que entró y lo que salió cada mes, de ${mesLargo(desde, true)} a ${mesLargo(hasta, true)}`}
                  tip={m => (
                    <>
                      <p className="mb-1 font-semibold">{mayuscula(mesLargo(m.mes, true))}{m.parcial && ', sin cerrar'}</p>
                      <BubbleRow color={SERIES[0].color} label="Entró" value={money(m.ingreso)} />
                      <BubbleRow color={SERIES[1].color} label="Salió" value={money(m.gasto)} />
                      <BubbleRow strong label="Quedó" value={money(m.neto)} />
                      {m.por_confirmar > 0 && <BubbleRow label="Por confirmar" value={money(m.por_confirmar)} />}
                    </>
                  )} />
              </ChartFrame>
              {curso && <p className="mt-2 text-sm text-ink-3">{mayuscula(mesLargo(curso.mes))} no ha terminado y no entra en los promedios.{curso.por_confirmar > 0 && ` Le faltan ${money(curso.por_confirmar)} que el banco avisó y no están en un estado.`}</p>}
            </Section>
            <Section title="Mes a mes"><Tabla meses={conDatos} onAbrir={abrir} /></Section>
          </div>
        )
      }}
    </Async>
  )
}

const monto = (id, header, meta) => ({ id, header, accessorKey: id, sortDescFirst: true, meta: { align: 'right', ...meta }, cell: c => <span className="num">{money(c.getValue())}</span> })

function Tabla({ meses, onAbrir }) {
  const columnas = useMemo(() => [
    { id: 'mes', header: 'Mes', accessorKey: 'mes', sortDescFirst: true, meta: { mobile: 'title' }, cell: c => <>{mayuscula(mesLargo(c.getValue(), true))}{c.row.original.parcial && <span className="ml-2 text-sm font-normal text-ink-3">en curso</span>}</> },
    { ...monto('ingreso', 'Entró'), cell: c => <span className="num"><span className="fila-tabla:hidden">Entró </span>{money(c.getValue())}</span> },
    { ...monto('gasto', 'Salió'), cell: c => <span className="num"><span className="fila-tabla:hidden">Salió </span>{money(c.getValue())}</span> },
    { ...monto('neto', 'Quedó', { mobile: 'value' }), cell: c => <span className={c.getValue() < 0 && !c.row.original.parcial ? 'num font-medium text-bad' : 'num font-medium'}>{money(c.getValue())}</span> },
    { id: 'ahorro_pct', header: 'Del ingreso', accessorKey: 'ahorro_pct', sortDescFirst: true, meta: { align: 'right', mobile: 'hide' }, cell: c => <span className="num">{c.row.original.parcial ? '—' : pct(c.getValue())}</span> },
  ], [])
  return <DataTable label="Mes a mes" data={meses} columns={columnas} getRowId={m => m.mes} initialSort={[{ id: 'mes', desc: true }]} pageSize={24} onRowClick={onAbrir} />
}
