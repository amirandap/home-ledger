import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { mayuscula, mesCorto, mesLargo, money, numero, pct, plural } from '@/lib/format'
import { useApi } from '@/lib/queries'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import BarList from '@/components/charts/BarList'
import ChartFrame, { BubbleRow } from '@/components/charts/ChartFrame'
import ColumnChart from '@/components/charts/ColumnChart'
import { Async, Empty } from '@/components/ui/Feedback'
import { Section } from '@/components/ui/Page'
import Detalle, { useDetalle } from './Detalle'
import { SIN_DETALLE, textoPeriodo } from './periodo'

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const COLORES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--series-6)', 'var(--series-7)']

export default function Habitos({ periodo: { desde, hasta } }) {
  const { buildTo } = useUrlFilters()
  const abierto = useDetalle()
  const q = useApi('/finanzas/habitos', { desde, hasta }, { placeholderData: p => p })
  return (
    <Async query={q} rows={12}>
      {d => {
        if (!d.meses.length) return <Empty title="No hay movimientos en este período">Elige otro período.</Empty>
        if (abierto) return <Detalle migas={[{ label: 'Hábitos', to: buildTo(SIN_DETALLE) }]} desde={d.desde} hasta={d.hasta} max={d.chicas.limite} />
        // Los totales son de meses cerrados: el detalle de una categoría se abre en ese mismo rango.
        const alRubro = id => `/analisis?tab=categorias&desde=${d.desde}&hasta=${d.hasta}&rubro=${id ?? 'ninguna'}`
        return (
          <div className="flex flex-col gap-11">
            <Metas d={d} alRubro={alRubro} />
            <Comparado titulo={tituloComida(d.comida)} datos={d.comida} meses={d.meses} alRubro={alRubro} vacio="No hay gasto en comida en este período." />
            <div className="grid gap-x-12 gap-y-11 lg:grid-cols-2">
              <Chicas c={d.chicas} to={x => buildTo({ comercio: x.comercio })} />
              <Semana dias={d.semana} />
            </div>
            {d.transporte.al_mes > 0 && <Comparado titulo={`Moverte te cuesta ${money(d.transporte.al_mes)} al mes`} datos={d.transporte} meses={d.meses} alRubro={alRubro} />}
          </div>
        )
      }}
    </Async>
  )
}

function Metas({ d, alRubro }) {
  const falta = d.ingreso_al_mes * (d.meta_ahorro_pct / 100) - d.ahorro_al_mes
  const titulo = d.ahorro_pct === null ? 'No entró dinero en este período' : d.ahorro_al_mes < 0 ? `Gastas ${money(-d.ahorro_al_mes)} más de lo que entra cada mes` : `Te queda el ${pct(d.ahorro_pct)} de lo que entra`
  return (
    <Section title={titulo}>
      <p className="max-w-prose text-ink-2">
        {mayuscula(textoPeriodo(d.desde, d.hasta))}{d.parcial ? ', con el mes sin cerrar' : `, ${plural(d.meses.length, 'mes cerrado', 'meses cerrados')}`}.
        {d.ahorro_pct !== null && (falta > 0 ? ` Para guardar el ${pct(d.meta_ahorro_pct)} que te pusiste de meta tendrías que gastar ${money(falta)} menos al mes.` : ` Cumples tu meta de guardar el ${pct(d.meta_ahorro_pct)}.`)}
      </p>
      <div className="mt-6 grid gap-x-10 gap-y-8 md:grid-cols-3">
        {d.grupos.map(g => {
          const pasa = g.meta_pct !== null && g.pct !== null && g.pct > g.meta_pct
          return (
            <div key={g.clave} className="min-w-0">
              <h3 className="text-sm font-medium text-ink-2">{g.nombre}</h3>
              <p className="figure mt-0.5 text-xl">{money(g.al_mes)}</p>
              <p className="mb-2 text-sm text-ink-3">
                {g.pct !== null && `${pct(g.pct)} del ingreso`}{g.meta_pct !== null && ', '}{g.meta_pct !== null && <span className={pasa ? 'text-bad' : undefined}>{pasa ? `sobre la meta de ${pct(g.meta_pct)}` : `meta ${pct(g.meta_pct)}`}</span>}
              </p>
              <ul>
                {g.rubros.map(r => (
                  <li key={r.rubro_id ?? 'ninguna'} className="border-b border-rule last:border-0">
                    <Link to={alRubro(r.rubro_id)} className="-mx-2 flex justify-between gap-4 rounded-sm px-2 py-1.5 hover:bg-sunken"><span className="min-w-0 truncate">{r.nombre}</span><span className="num">{money(r.al_mes)}</span></Link>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>
      <p className="mt-3 text-sm text-ink-3">Montos al mes. Qué cuenta en cada grupo y las metas se cambian en <Link className="link" to="/sistema?tab=configuracion">Configuración</Link>.</p>
    </Section>
  )
}

function tituloComida({ al_mes: total, partes }) {
  const [casa, ...fuera] = partes
  const afuera = fuera.reduce((a, p) => a + p.al_mes, 0)
  if (!total) return 'Comida'
  return casa && afuera ? `Comer te cuesta ${money(total)} al mes; ${pct((afuera / total) * 100)} es fuera o a domicilio` : `Comer te cuesta ${money(total)} al mes`
}

/** Unas pocas categorías mes a mes, con cuántas compras son y cuánto cuesta cada una. */
function Comparado({ titulo, datos, meses, alRubro, vacio }) {
  const series = datos.partes.map((p, i) => ({ key: String(p.rubro_id), label: p.nombre, color: COLORES[i] }))
  const filas = meses.map((mes, i) => ({ mes, ...Object.fromEntries(datos.partes.map(p => [p.rubro_id, p.serie[i]])) }))
  const total = f => series.reduce((a, s) => a + f[s.key], 0)
  return (
    <Section title={titulo}>
      {!series.length ? <p className="text-ink-2">{vacio}</p> : (
        <div className="grid gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,1fr)_21rem]">
          {filas.length > 1 && (
            <ChartFrame label={titulo} legend={series} table={{ head: ['Mes', ...series.map(s => s.label), 'Total'], rows: filas.map(f => [mayuscula(mesLargo(f.mes, true)), ...series.map(s => money(f[s.key])), money(total(f))]) }}>
              <ColumnChart stacked data={filas} series={series} height={220} label={titulo} xLabel={f => mesCorto(f.mes)}
                tip={f => <><p className="mb-1 font-semibold">{mayuscula(mesLargo(f.mes, true))}</p>{series.map(s => <BubbleRow key={s.key} color={s.color} label={s.label} value={money(f[s.key])} />)}<BubbleRow strong label="Total" value={money(total(f))} /></>} />
            </ChartFrame>
          )}
          <BarList items={datos.partes.map(p => ({ key: p.rubro_id, label: p.nombre, value: p.al_mes, to: alRubro(p.rubro_id), note: `${numero(p.compras_al_mes, p.compras_al_mes < 10 ? 1 : 0)} compras al mes, ${money(p.por_compra)} cada una` }))} />
        </div>
      )}
    </Section>
  )
}

function Chicas({ c, to }) {
  return (
    <Section title={`Compras de menos de ${money(c.limite)}`}>
      {!c.comercios.length ? <p className="text-ink-2">No hubo compras de menos de {money(c.limite)}.</p> : (
        <>
          <p className="mb-1 text-ink-2">Son {plural(c.compras_al_mes, 'compra', 'compras')} y {money(c.al_mes)} al mes, el {pct(c.pct_gasto, 1)} de lo que gastas.</p>
          <BarList items={c.comercios.map(x => ({ key: x.comercio, label: x.comercio, value: x.al_mes, to: to(x), note: `${plural(x.n, 'vez', 'veces')} en el período, ${money(x.por_compra)} cada una` }))} />
        </>
      )}
    </Section>
  )
}

function Semana({ dias }) {
  const mayor = useMemo(() => dias.reduce((a, b) => (b.promedio > a.promedio ? b : a)), [dias])
  if (!mayor.promedio) return null
  const plurales = mayor.dia === 0 || mayor.dia === 6 ? `${DIAS[mayor.dia]}s` : DIAS[mayor.dia]
  return (
    <Section title={`Los ${plurales} es cuando más gastas en gustos`}>
      <ChartFrame label="Gasto en gustos por día de la semana" table={{ head: ['Día', 'Promedio'], rows: dias.map(x => [mayuscula(DIAS[x.dia]), money(x.promedio)]) }}>
        <ColumnChart data={dias} series={[{ key: 'promedio', color: 'var(--series-1)' }]} height={230} format={v => money(v)} label="Gasto promedio en gustos por día de la semana" xLabel={x => DIAS[x.dia].slice(0, 3)}
          tip={x => <BubbleRow label={`Un ${DIAS[x.dia]}`} value={money(x.promedio)} />} />
      </ChartFrame>
    </Section>
  )
}
