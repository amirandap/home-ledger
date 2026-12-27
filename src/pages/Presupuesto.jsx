import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { mayuscula, mesLargo, money, plural, sumarMeses } from '@/lib/format'
import { useAction, useApi } from '@/lib/queries'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import DrilldownPanel from '@/components/DrilldownPanel'
import Button from '@/components/ui/Button'
import { Async, Empty } from '@/components/ui/Feedback'
import { Segmented } from '@/components/ui/Field'
import { Figure, Figures, PageHeader, Section } from '@/components/ui/Page'
import { MesNav, useMeses, useMesUrl } from './analisis/periodo'
import Ingresos from './presupuesto/Ingresos'
import Monto from './presupuesto/Monto'
import Sugerir from './presupuesto/Sugerir'

const PLAN_MESES = 12 // hasta cuántos meses adelante se puede planear

export default function Presupuesto() {
  const { get, buildTo } = useUrlFilters()
  const { actual, primero } = useMeses()
  const mes = useMesUrl('mes') || actual
  const rubro = get('rubro')
  const q = useApi('/presupuesto', { mes }, { placeholderData: p => p })
  return (
    <>
      <PageHeader title="Presupuesto" actions={<MesNav mes={mes} primero={primero} ultimo={sumarMeses(actual, PLAN_MESES)} />} />
      <Async query={q} rows={12}>
        {d => (rubro ? <Detalle d={d} rubro={rubro} volver={buildTo({ rubro: null, orden: null, dir: null, desde_fila: null })} /> : <Contenido key={d.mes} d={d} />)}
      </Async>
    </>
  )
}

function Detalle({ d, rubro, volver }) {
  const r = [...d.rubros, ...d.sin_presupuesto].find(x => String(x.rubro_id ?? 'ninguna') === rubro)
  const pendiente = r?.por_confirmar > 0
  return (
    <DrilldownPanel crumbs={[{ label: `Presupuesto de ${mesLargo(d.mes, true)}`, to: volver }, { label: r?.nombre || 'Categoría' }]} filters={{ categoria: rubro, tipo: 'gasto', desde: d.mes, hasta: d.mes, avisos: pendiente ? 1 : null }}>
      {r && (
        <Figures className="mt-2 mb-8">
          <Figure label="Gastado" value={money(r.gastado)} note={pendiente ? `incluye ${money(r.por_confirmar)} por confirmar` : undefined} />
          <Figure label="Presupuesto" value={r.presupuesto ? money(r.presupuesto) : 'Sin poner'} />
          {r.presupuesto && <Figure label="Queda" value={money(r.queda)} tone={r.queda < 0 ? 'bad' : undefined} />}
          {r.habitual > 0 && <Figure label="Un mes habitual" value={money(r.habitual)} />}
        </Figures>
      )}
    </DrilldownPanel>
  )
}

const nombres = rs => (rs.length > 3 ? plural(rs.length, 'categoría', 'categorías') : rs.map(r => r.nombre).join(', ').replace(/, ([^,]*)$/, ' y $1'))

function titular(d) {
  if (!d.rubros.length) return 'Todavía no tienes presupuesto'
  if (d.futuro) return `Para ${mesLargo(d.mes)} tienes ${money(d.total.presupuesto)}`
  if (!d.parcial && !d.total.gasto) return `No hay gastos en ${mesLargo(d.mes, true)}`
  const pasados = d.rubros.filter(r => r.estado === 'pasado')
  const riesgo = d.rubros.filter(r => r.estado === 'riesgo')
  if (pasados.length) return `Te pasaste en ${nombres(pasados)}`
  if (riesgo.length) return `A este ritmo te pasas en ${nombres(riesgo)}`
  return d.parcial ? 'Vas dentro del presupuesto' : 'Te mantuviste dentro del presupuesto'
}

function Contenido({ d }) {
  const [alcance, setAlcance] = useState('todos')
  const [sugiriendo, setSugiriendo] = useState(false)
  const soloMes = alcance === 'mes'
  const guardar = useAction(m => api('/presupuesto', { method: 'PUT', body: { mes: d.mes, solo_mes: soloMes, montos: [m] } }), { ok: (_, m) => (m.monto ? 'Guardado' : 'Quitado') })
  const copiar = useAction(() => api('/presupuesto/copiar', { body: { mes: d.mes } }), { ok: r => `${plural(r.copiados, 'monto copiado', 'montos copiados')} de ${mesLargo(r.de)}` })
  const t = d.total
  const faltan = d.dias - d.dia
  const haySugeridos = [...d.sin_presupuesto, ...d.rubros].some(r => r.rubro_id && r.sugerido && r.sugerido !== r.presupuesto)
  const acciones = (
    <div className="flex flex-wrap gap-2">
      {d.copiar_de && <Button size="sm" loading={copiar.isPending} onClick={() => copiar.mutate()}>Copiar de {mesLargo(d.copiar_de)}</Button>}
      {haySugeridos && <Button size="sm" onClick={() => setSugiriendo(true)}>Sugerir montos</Button>}
    </div>
  )
  const fila = r => <Fila key={r.rubro_id ?? 'ninguna'} r={r} d={d} onSave={monto => guardar.mutateAsync({ rubro_id: r.rubro_id, monto })} />
  if (!d.rubros.length && !d.sin_presupuesto.length && !d.ingresos.fuentes.length) return <Empty title="No hay gastos con qué armar un presupuesto">Sube un estado de cuenta en Cuentas y vuelve.</Empty>
  return (
    <div className="flex flex-col gap-11">
      <Section title={titular(d)} actions={acciones}>
        {!d.rubros.length ? <p className="max-w-prose text-ink-2">Ponle un monto a las categorías que quieras controlar, o empieza con los sugeridos.</p> : (
          <>
            <Figures className="mt-2 mb-6">
              <Figure label="Presupuesto" value={money(t.presupuesto)} />
              {d.futuro ? <><Figure label="Sueles gastar en lo mismo" value={money(t.proyectado)} /><Figure label="Esperas que entre" value={money(d.ingresos.esperado)} /></> : <>
              <Figure label="Gastado" value={money(t.gastado)} note={t.por_confirmar > 0 ? 'con lo que falta por confirmar' : undefined} />
              <Figure label={d.parcial ? 'Queda' : 'Quedó'} value={money(t.queda)} tone={t.queda < 0 ? 'bad' : undefined} note={d.parcial && faltan > 0 && t.queda > 0 ? `${money(t.queda / faltan)} por día, ${faltan === 1 ? 'falta 1 día' : `faltan ${faltan} días`}` : undefined} />
              </>}
              {d.parcial && faltan > 0 && <Figure label="A este ritmo terminas en" value={money(t.proyectado)} note={t.proyectado > t.presupuesto ? `${money(t.proyectado - t.presupuesto)} de más` : undefined} />}
            </Figures>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
              <span className="flex flex-wrap gap-x-5 text-sm text-ink-2">
                {d.parcial && <span className="flex items-center gap-1.5"><span className="h-3.5 w-0.5 bg-ink" aria-hidden />Lo normal al día {d.dia}</span>}
                {d.rubros.some(r => r.por_confirmar > 0) && <span className="flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-(--series-1) opacity-45" aria-hidden />Por confirmar</span>}
              </span>
              <span className="flex flex-wrap items-center gap-2.5 text-sm text-ink-2">Los cambios valen para<Segmented size="sm" label="Los cambios valen para" value={alcance} onChange={setAlcance} options={[{ value: 'todos', label: 'todos los meses' }, { value: 'mes', label: `solo ${mesLargo(d.mes)}` }]} /></span>
            </div>
            <Encabezado />
            <ul>{d.rubros.map(fila)}</ul>
          </>
        )}
      </Section>
      {d.sin_presupuesto.length > 0 && (
        <Section title={t.sin_presupuesto > 0 ? `Sin presupuesto: ${money(t.sin_presupuesto)}` : 'Sin presupuesto'}>
          <ul>{d.sin_presupuesto.map(fila)}</ul>
        </Section>
      )}
      <Ingresos d={d} soloMes={soloMes} />
      {sugiriendo && <Sugerir d={d} soloMes={soloMes} onClose={() => setSugiriendo(false)} />}
    </div>
  )
}

const COLUMNAS = 'lg:grid-cols-[12rem_minmax(0,1fr)_7rem_9rem_7rem]'

const Encabezado = () => (
  <div aria-hidden className={cn('hidden gap-x-5 border-b border-edge/60 pb-2 text-sm font-semibold text-ink-2 lg:grid', COLUMNAS)}>
    <span>Categoría</span><span /><span className="text-right">Gastado</span><span className="text-right">Presupuesto</span><span className="text-right">Queda</span>
  </div>
)

/** Qué decir de un rubro. Los que van bien no llevan nota: así resaltan los que no. */
function nota(r, d) {
  return [
    r.estado === 'riesgo' && (d.futuro ? `normalmente gastas ${money(r.habitual)}` : `a este ritmo termina en ${money(r.proyectado)}`),
    !r.presupuesto && r.habitual >= 1 && `${money(r.habitual)} en un mes habitual`,
    r.solo_mes && r.presupuesto && `monto solo de ${mesLargo(d.mes)}`,
  ].filter(Boolean).join(' · ')
}

/** Una categoría: barra contra su monto, y el monto editable en la misma fila. */
function Fila({ r, d, onSave }) {
  const { buildTo } = useUrlFilters()
  const con = !!r.presupuesto
  const pasado = r.estado === 'pasado'
  const texto = nota(r, d)
  const parte = v => `${Math.min(100, Math.max(0, (v / r.presupuesto) * 100))}%`
  return (
    <li className={cn('grid grid-cols-[minmax(0,1fr)_9rem] items-center gap-x-5 gap-y-1.5 border-b border-rule py-3', COLUMNAS)}>
      <Link to={buildTo({ rubro: r.rubro_id ?? 'ninguna' })} className="min-w-0 truncate font-medium hover:underline">{r.nombre}</Link>
      <div className={cn('min-w-0 max-lg:order-3 max-lg:col-span-2', (!con || d.futuro) && !texto && 'max-lg:hidden')}>
        {con && !d.futuro && (
          <span className="relative block h-2 rounded-sm bg-sunken" role="img" aria-label={`${r.nombre}: ${money(r.gastado)} de ${money(r.presupuesto)}`}>
            <span className={cn('absolute inset-y-0 left-0 rounded-sm', pasado ? 'bg-bad' : 'bg-(--series-1)')} style={{ width: parte(r.gastado - r.por_confirmar) }} />
            {r.por_confirmar > 0 && <span className={cn('absolute inset-y-0 rounded-r-sm opacity-45', pasado ? 'bg-bad' : 'bg-(--series-1)')} style={{ left: parte(r.gastado - r.por_confirmar), right: `calc(100% - ${parte(r.gastado)})` }} />}
            {d.parcial && r.esperado > 0 && <span className="absolute -inset-y-1 w-0.5 bg-ink" style={{ left: `calc(${parte(r.esperado)} - 1px)` }} />}
          </span>
        )}
        {texto && <span className={cn('block text-sm', con && !d.futuro && 'mt-1.5', r.estado === 'riesgo' ? 'text-warn' : 'text-ink-3')}>{mayuscula(texto)}</span>}
      </div>
      <span className="num text-right max-lg:order-4 max-lg:text-left"><span className="text-ink-3 lg:hidden">Gastado </span>{money(r.gastado)}</span>
      <span className="max-lg:order-5">
        {r.rubro_id ? <Monto value={r.presupuesto} placeholder={con ? undefined : 'Sin poner'} aria-label={`Presupuesto de ${r.nombre}`} onSave={onSave} />
          : <Link className="link block text-right text-sm" to={`/movimientos?categoria=ninguna&tipo=gasto&desde=${d.mes}&hasta=${d.mes}`}>Categorizar</Link>}
      </span>
      <span className={cn('num text-right font-medium max-lg:order-2', pasado && 'text-bad')}>{con && <><span className="font-normal text-ink-3 lg:hidden">{pasado ? '' : 'Queda '}</span>{money(r.queda)}</>}</span>
    </li>
  )
}
