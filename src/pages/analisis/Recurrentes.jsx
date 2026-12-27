import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { fecha, mesLargo, money, plural } from '@/lib/format'
import { useApi } from '@/lib/queries'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import { Sparkline } from '@/components/charts/LineChart'
import DataTable from '@/components/DataTable'
import { Async, Empty } from '@/components/ui/Feedback'
import { Section } from '@/components/ui/Page'
import Status from '@/components/ui/Status'
import Detalle, { useDetalle } from './Detalle'
import { SIN_DETALLE } from './periodo'

const precio = (v, moneda) => money(v, moneda, moneda === 'USD' ? 2 : 0)

/** 'al mes', 'cada 3 meses', 'en 3 cargos al mes' */
const ritmo = i => `${i.cargos > 1 ? `en ${i.cargos} cargos ` : ''}${i.cada === 1 ? 'al mes' : `cada ${i.cada} meses`}`

export default function Recurrentes() {
  const { buildTo, patch } = useUrlFilters()
  const abierto = useDetalle()
  const q = useApi('/finanzas/recurrentes')
  return (
    <Async query={q} rows={12}>
      {d => {
        if (abierto) return <Detalle migas={[{ label: 'Recurrentes', to: buildTo(SIN_DETALLE) }]} desde={d.desde} hasta={d.hasta} />
        if (!d.items.length) return <Empty title="Todavía no hay cargos que se repitan">Aparecen aquí cuando un mismo comercio cobra tres meses o más.</Empty>
        const activos = d.items.filter(i => i.activo)
        const suben = activos.filter(i => i.cambio?.pct > 0)
        const terminaron = d.items.filter(i => !i.activo)
        const sinSeguir = activos.filter(i => !i.en_pagos).length
        return (
          <div className="flex flex-col gap-10">
            <Section title={`Tus cargos fijos suman ${money(d.total.al_mes)} al mes`}>
              <p className="max-w-prose text-ink-2">
                {money(d.total.al_anio)} al año en {plural(d.total.n, 'cargo', 'cargos')}{activos.some(i => i.moneda === 'USD') && `, los de dólares a ${money(d.tasa.usd_dop, 'DOP', 2)}`}.
                {sinSeguir > 0 && (sinSeguir === 1 ? ' Uno no está anotado en Pagos.' : ` ${sinSeguir} no están anotados en Pagos.`)}
              </p>
            </Section>
            {(suben.length > 0 || terminaron.length > 0) && (
              <div className="grid gap-x-12 gap-y-10 lg:grid-cols-2">
                {suben.length > 0 && (
                  <Section title="Subieron de precio">
                    <Lista items={suben} to={i => buildTo({ comercio: i.comercio })} detalle={i => `Desde ${mesLargo(i.cambio.desde, true)}, ${Math.round(i.cambio.pct)}% más`} valor={i => <>{precio(i.cambio.de, i.moneda)} → <b className="font-semibold">{precio(i.cambio.a, i.moneda)}</b></>} />
                  </Section>
                )}
                {terminaron.length > 0 && (
                  <Section title="Dejaron de llegar">
                    <Lista items={terminaron} to={i => buildTo({ comercio: i.comercio })} detalle={i => `Último cargo el ${fecha(i.ultima)}`} valor={i => `${precio(i.monto, i.moneda)} ${ritmo(i)}`} />
                  </Section>
                )}
              </div>
            )}
            <Section title="Lo que se cobra hoy"><Tabla items={activos} onAbrir={i => patch({ comercio: i.comercio })} /></Section>
          </div>
        )
      }}
    </Async>
  )
}

function Lista({ items, to, detalle, valor }) {
  return (
    <ul>
      {items.map(i => (
        <li key={`${i.comercio}${i.moneda}`} className="border-b border-rule last:border-0">
          <Link to={to(i)} className="-mx-2 flex items-start justify-between gap-4 rounded-sm px-2 py-2.5 hover:bg-sunken">
            <span className="min-w-0"><span className="block truncate font-medium">{i.comercio}</span><span className="block text-sm text-ink-3">{detalle(i)}</span></span>
            <span className="num shrink-0">{valor(i)}</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

function Tabla({ items, onAbrir }) {
  const columnas = useMemo(() => [
    { id: 'comercio', header: 'Comercio', accessorKey: 'comercio', meta: { mobile: 'title', width: 'w-full', wrap: true } },
    { id: 'categoria', header: 'Categoría', accessorKey: 'categoria', cell: c => c.getValue() || <span className="text-ink-3">Sin categoría</span> },
    { id: 'serie', header: '12 meses', enableSorting: false, accessorFn: i => i.serie.length, meta: { mobile: 'hide' }, cell: c => <Sparkline values={c.row.original.serie.slice(0, -1)} width={96} /> },
    { id: 'monto', header: 'Cuánto', accessorKey: 'al_mes_dop', sortDescFirst: true, cell: c => <><span className="num">{c.row.original.clase === 'parecido' && 'unos '}{precio(c.row.original.monto, c.row.original.moneda)}</span> <span className="text-ink-3">{ritmo(c.row.original)}</span></> },
    { id: 'ultima', header: 'Último', accessorKey: 'ultima', sortDescFirst: true, meta: { mobile: 'hide' }, cell: c => <span className="num">{fecha(c.getValue())}</span> },
    { id: 'en_pagos', header: 'En Pagos', accessorKey: 'en_pagos', cell: c => (c.getValue() ? <Status tone="good">Anotado</Status> : <Link className="link text-sm" to="/pagos?tab=recurrentes">Anotar en Pagos</Link>) },
    { id: 'al_anio_dop', header: 'Al año', accessorKey: 'al_anio_dop', sortDescFirst: true, meta: { align: 'right', mobile: 'value' }, cell: c => <span className="num font-medium">{money(c.getValue())}</span> },
  ], [])
  return <DataTable label="Cargos que se repiten" data={items} columns={columnas} getRowId={i => `${i.comercio}|${i.moneda}`} initialSort={[{ id: 'al_anio_dop', desc: true }]} pageSize={100} onRowClick={onAbrir} />
}
