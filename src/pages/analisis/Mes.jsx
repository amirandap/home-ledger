import { useState } from 'react'
import { Link } from 'react-router-dom'
import { mayuscula, mesLargo, money, moneyShort, pct, plural } from '@/lib/format'
import { useApi } from '@/lib/queries'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import BarList from '@/components/charts/BarList'
import DataTable from '@/components/DataTable'
import FilterBreadcrumb from '@/components/FilterBreadcrumb'
import TransactionEditor from '@/components/TransactionEditor'
import { COLUMNAS_MOVIMIENTO } from '@/components/TransactionsTable'
import { Async, Empty } from '@/components/ui/Feedback'
import { Figure, Figures, Section } from '@/components/ui/Page'
import Detalle, { useDetalle } from './Detalle'
import { MesNav } from './periodo'

/** Un mes por dentro. Es un nivel de Meses: ?mes=AAAA-MM. */
export default function Mes({ mes, periodo }) {
  const { get, buildTo } = useUrlFilters()
  const abierto = useDetalle()
  const q = useApi('/finanzas/mes', { mes }, { enabled: !abierto })
  const nombre = mayuscula(mesLargo(mes, true))
  // Si se llegó por un período de un solo mes, "Meses" vuelve a los últimos 12.
  const migas = [{ label: 'Meses', to: buildTo({ mes: null, rubro: null, sub: null, comercio: null, ingreso: null, ...(get('mes') ? {} : { desde: null, hasta: null }) }) }, { label: nombre, to: buildTo({ rubro: null, sub: null, comercio: null, ingreso: null }) }]
  if (abierto) return <Detalle migas={migas} desde={mes} hasta={mes} />
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-x-4">
        <FilterBreadcrumb items={migas} />
        {get('mes') && <div className="mb-4"><MesNav mes={mes} primero={periodo.primero} ultimo={periodo.actual} /></div>}
      </div>
      <Async query={q} rows={12}>{d => (d.ingreso || d.gasto || d.por_confirmar.gasto ? <Contenido d={d} /> : <Empty title={`No hay movimientos en ${mesLargo(mes, true)}`}>Puede que falte subir el estado de cuenta de ese mes.</Empty>)}</Async>
    </>
  )
}

/** '12% más de lo habitual' o 'como siempre'. En un mes sin terminar no se compara contra meses completos. */
function contra(valor, habitual) {
  if (!habitual) return undefined
  const dif = Math.round((valor / habitual - 1) * 100)
  return Math.abs(dif) < 3 ? 'como siempre' : `${Math.abs(dif)}% ${dif > 0 ? 'más' : 'menos'} de lo habitual`
}

function titular(d) {
  const mes = mesLargo(d.mes)
  if (d.parcial) return `En lo que va de ${mes} salieron ${money(d.gasto)}`
  return d.neto < 0 ? `En ${mes} gastaste ${money(-d.neto)} más de lo que entró` : `En ${mes} te quedaron ${money(d.neto)}`
}

function Contenido({ d }) {
  const { buildTo } = useUrlFilters()
  const h = d.habitual
  const c = d.calidad
  const mes = d.mes
  const arreglar = [
    c.sin_tipo > 0 && [`${plural(c.sin_tipo, 'movimiento sin tipo no cuenta', 'movimientos sin tipo no cuentan')} en ningún total`, `/movimientos?tipo=ninguno&desde=${mes}&hasta=${mes}`],
    c.sin_convertir > 0 && [`${plural(c.sin_convertir, 'movimiento en otra moneda no se suma', 'movimientos en otra moneda no se suman')}`, `/movimientos?desde=${mes}&hasta=${mes}`],
    c.pagos_tarjeta_mal > 0 && [`${plural(c.pagos_tarjeta_mal, 'pago de tarjeta cuenta', 'pagos de tarjeta cuentan')} como gasto o ingreso`, `/movimientos?q=pago&tipo=gasto,ingreso&desde=${mes}&hasta=${mes}`],
    c.meses_sin_tasa.length > 0 && [`Falta la tasa del dólar del mes: se usa la de ${d.tasa.mes ? mesLargo(d.tasa.mes, true) : 'respaldo'}`, '/sistema?tab=tasas'],
  ].filter(Boolean)
  return (
    <div className="flex flex-col gap-11">
      <Section title={titular(d)}>
        <Figures className="mt-2">
          <Figure label="Entró" value={money(d.ingreso)} note={d.parcial ? h.ingreso && `habitual ${moneyShort(h.ingreso)} al mes` : contra(d.ingreso, h.ingreso)} />
          <Figure label="Salió" value={money(d.gasto)} note={d.por_confirmar.gasto > 0 ? `más ${money(d.por_confirmar.gasto)} por confirmar` : contra(d.gasto, h.gasto)} />
          <Figure label="Quedó" value={money(d.neto)} tone={d.neto < 0 && !d.parcial ? 'bad' : undefined} note={d.ahorro_pct !== null && !d.parcial ? `${pct(d.ahorro_pct)} de lo que entró, meta ${pct(d.meta_ahorro_pct)}` : undefined} />
          {d.hace_un_anio
            ? <Figure label={`Salió en ${mesLargo(d.hace_un_anio.mes, true)}`} value={money(d.hace_un_anio.gasto)} />
            : <Figure label="Un mes habitual" value={money(h.gasto)} note={h.meses ? `promedio de ${plural(h.meses, 'mes', 'meses')}` : undefined} />}
        </Figures>
        <p className="mt-4 text-sm text-ink-3">
          {d.gasto_usd > 0 && `Incluye ${money(d.gasto_usd, 'USD', 2)} de gasto${d.ingreso_usd > 0 ? ` y ${money(d.ingreso_usd, 'USD', 2)} de ingreso` : ''} a ${money(d.tasa.usd_dop, 'DOP', 2)} por dólar. `}
          {!d.gasto_usd && d.ingreso_usd > 0 && `Incluye ${money(d.ingreso_usd, 'USD', 2)} de ingreso a ${money(d.tasa.usd_dop, 'DOP', 2)} por dólar. `}
          {d.devoluciones > 0 && `Ya se restaron ${money(d.devoluciones)} de devoluciones.`}
        </p>
        {arreglar.length > 0 && <ul className="mt-2 text-sm">{arreglar.map(([texto, to]) => <li key={texto} className="py-0.5 text-warn">{texto}. <Link className="link" to={to}>Revisar</Link></li>)}</ul>}
      </Section>

      <div className="grid gap-x-12 gap-y-11 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <Section title="En qué se fue" note={h.meses > 0 && <span className="flex items-center gap-1.5"><span className="h-3.5 w-0.5 bg-ink" aria-hidden />Mes habitual</span>}>
          <BarList targetLabel="Mes habitual" items={d.rubros.filter(r => r.total > 0 || r.por_confirmar > 0).sort((a, b) => b.total - a.total || b.por_confirmar - a.por_confirmar).map(r => ({
            key: r.rubro_id ?? 'ninguna', label: r.nombre, value: r.total, target: r.habitual, to: buildTo({ rubro: r.rubro_id ?? 'ninguna' }), note: notaRubro(r, d),
          }))} />
          <SinCargo rubros={d.rubros.filter(r => !r.total && !r.por_confirmar && r.habitual > 0)} parcial={d.parcial} />
        </Section>
        <div className="flex min-w-0 flex-col gap-11">
          <Section title="De dónde entró">
            {!d.ingresos.length ? <p className="text-ink-2">No entró dinero este mes.</p>
              : <BarList items={d.ingresos.map(i => ({ key: i.rubro_id ?? 'ninguna', label: i.nombre, value: i.total, to: buildTo({ ingreso: i.rubro_id ?? 'ninguna' }) }))} />}
          </Section>
          <Section title="Comercios">
            {!d.comercios.length ? <p className="text-ink-2">Ningún comercio este mes.</p>
              : <BarList items={d.comercios.map(x => ({ key: x.comercio, label: x.comercio, value: x.total, note: x.n > 1 ? `${x.n} compras` : null, to: buildTo({ comercio: x.comercio }) }))} />}
          </Section>
        </div>
      </div>

      <Section title="Los gastos más grandes"><Mayores filas={d.mayores} /></Section>
    </div>
  )
}

/** Solo se comenta lo que se salió de lo normal: con todas las filas anotadas no resalta ninguna. */
function notaRubro(r, d) {
  const partes = []
  if (r.por_confirmar > 0) partes.push(`más ${money(r.por_confirmar)} por confirmar`)
  const total = r.total + r.por_confirmar
  const dif = r.habitual === null ? 0 : total - r.habitual
  const notable = Math.abs(dif) > d.habitual.gasto * 0.02 && Math.abs(dif) > r.habitual * 0.2
  if (notable && (dif > 0 || !d.parcial)) partes.push(`${money(Math.abs(dif))} ${dif > 0 ? 'sobre' : 'bajo'} lo habitual`)
  return partes.join(' · ') || null
}

function SinCargo({ rubros, parcial }) {
  if (!rubros.length) return null
  return <p className="mt-3 text-sm text-ink-3">{parcial ? 'Todavía sin gasto' : 'Sin gasto este mes'}: {rubros.map(r => `${r.nombre} (habitual ${money(r.habitual)})`).join(', ')}.</p>
}

function Mayores({ filas }) {
  const [editando, setEditando] = useState(null)
  return (
    <>
      <DataTable label="Los gastos más grandes" data={filas} columns={COLUMNAS_MOVIMIENTO} onRowClick={r => setEditando(r.id)} />
      {editando !== null && <TransactionEditor transactionId={editando} onClose={() => setEditando(null)} />}
    </>
  )
}
