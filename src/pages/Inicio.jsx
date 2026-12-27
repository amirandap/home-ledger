import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarCheck, Check, CircleAlert, Info, RefreshCw, TriangleAlert } from 'lucide-react'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import {
  bimoneda, diaNumero, diaSemana, enDias, fecha, fechaCorta, fechaDia, fechaLarga, haceCuanto, mayuscula, mesCorto, mesLargo, money, moneyShort, pct, plural,
} from '@/lib/format'
import { useAction, useApi } from '@/lib/queries'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import BarList from '@/components/charts/BarList'
import ChartFrame, { BubbleRow } from '@/components/charts/ChartFrame'
import LineChart from '@/components/charts/LineChart'
import { TwoCurrency } from '@/components/ui/Amount'
import Button from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Field'
import { Async, Empty, ErrorState, Skeleton, useFeedback } from '@/components/ui/Feedback'
import { Figure, Figures, PageHeader, Section } from '@/components/ui/Page'
import Status, { Tag } from '@/components/ui/Status'

const HORIZONTES = [15, 30, 60].map(d => ({ value: d, label: `${d} días` }))
const FILA = 'grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_21rem]'
// En el teléfono las dos columnas se funden en una, en el orden de `order-*`.
const COLUMNA = 'contents lg:flex lg:min-w-0 lg:flex-col lg:gap-11'

export default function Inicio() {
  const { get, patch } = useUrlFilters()
  const dias = Number(get('dias')) || null
  const q = useApi('/inicio', { dias }, { placeholderData: p => p, refetchOnWindowFocus: true })
  return (
    <Async query={q} rows={10}>
      {d => (
        <div className="flex flex-col gap-12">
          <div className={FILA}>
            <div className={COLUMNA}>
              <Proyeccion d={d} onDias={v => patch({ dias: v })} />
              <div className="order-3"><Agenda pagos={d.pagos} horizonte={d.horizonte} hoy={d.hoy} /></div>
            </div>
            <div className={COLUMNA}>
              <div className="order-1"><Atencion items={d.atencion} /></div>
              <div className="order-2"><Efectivo e={d.efectivo} /></div>
              <div className="order-4"><Tarjetas tarjetas={d.tarjetas} /></div>
              <Cobros />
            </div>
          </div>
          <div className={FILA}>
            <Mes mes={d.mes} />
            <Rubros mes={d.mes} />
          </div>
        </div>
      )}
    </Async>
  )
}

// ── ¿Me alcanza? ────────────────────────────────────────────────────────────

function titular({ proyeccion: p, efectivo: e, horizonte }) {
  const fin = fechaLarga(p.final.fecha).replace(/^\S+ /, '')
  if (!e.cuentas.some(c => c.confiable)) return ['Falta tu punto de partida', e.cuentas.length ? 'Escribe cuánto tenía una de tus cuentas en una fecha. Desde ahí se calcula lo demás.' : 'Agrega tu cuenta de banco y cuánto tiene. Desde ahí se calcula lo demás.', null]
  if (!p.alcanza && p.minimo.saldo >= 0) return [`Te alcanza, pero bajas de tu colchón`, `El ${fechaLarga(p.minimo.fecha)} te quedan ${money(p.minimo.saldo)}: ${money(p.faltante)} menos que los ${money(p.colchon)} que quieres conservar.`, 'bad']
  if (!p.alcanza) {
    return [`No te alcanza: faltan ${money(p.faltante)}`, `${p.descubierto ? `El ${fechaLarga(p.descubierto.fecha)}, con ${p.descubierto.nombre}, te quedas sin saldo. ` : ''}Tu punto más bajo es el ${fechaLarga(p.minimo.fecha)}, con ${money(p.minimo.saldo)}.`, 'bad']
  }
  if (p.minimo.fecha === p.dias[0].fecha) return [`Te alcanza hasta el ${fin}`, `Tu saldo no baja de lo que tienes hoy en los próximos ${horizonte} días.`, null]
  return [`Te alcanza hasta el ${fin}`, `Tu punto más bajo es el ${fechaLarga(p.minimo.fecha)}, con ${money(p.minimo.saldo)}.`, null]
}

function Proyeccion({ d, onDias }) {
  const { proyeccion: p, pagos, efectivo, tasa } = d
  const [titulo, detalle, tono] = titular(d)
  const porFecha = new Map()
  for (const i of pagos.items) {
    const f = i.vence < d.hoy ? d.hoy : i.vence
    if (i.estado !== 'por_confirmar' || i.falta_en_saldo) porFecha.set(f, [...(porFecha.get(f) || []), i])
  }
  const idxMin = p.dias.findIndex(x => x.fecha === p.minimo.fecha)
  const notas = [
    idxMin > 0 && { index: idxMin, value: p.minimo.saldo, text: `${money(p.minimo.saldo)} el ${fechaCorta(p.minimo.fecha)}`, below: true, tone: p.alcanza ? null : 'bad' },
  ].filter(Boolean)
  const cada = Math.max(1, Math.round(p.dias.length / 5))
  if (!efectivo.cuentas.some(c => c.confiable)) {
    return <PageHeader title={titulo} lead={detalle}><Button variant="primary" to="/cuentas" className="mt-5">{efectivo.cuentas.length ? 'Registrar el saldo' : 'Agregar una cuenta'}</Button></PageHeader>
  }
  return (
    <div className="min-w-0">
      <PageHeader title={titulo} lead={detalle} actions={<Segmented size="sm" label="Período de la proyección" value={d.horizonte} onChange={onDias} options={HORIZONTES} />} />
      {tono === 'bad' && <span className="sr-only">Atención: el saldo proyectado no cubre los pagos.</span>}
      <Figures className="mb-6">
        <Figure label="En el banco hoy" value={money(efectivo.DOP)} note={efectivo.USD ? `más ${money(efectivo.USD, 'USD', 2)}` : efectivo.al ? `al ${fecha(efectivo.al)}` : undefined} />
        <Figure label={`Por pagar en ${d.horizonte} días`} value={money(pagos.horizonte.dop)} note={pagos.horizonte.usd ? `más ${money(pagos.horizonte.usd, 'USD', 2)}` : plural(pagos.horizonte.n, 'pago', 'pagos')} />
        <Figure label="Por entrar" value={money(pagos.entradas.dop)} note={pagos.entradas.usd ? `más ${money(pagos.entradas.usd, 'USD', 2)}` : plural(pagos.entradas.n, 'ingreso previsto', 'ingresos previstos')} />
        <Figure label={`Quedaría el ${fechaCorta(p.final.fecha)}`} value={money(p.final.saldo)} tone={p.final.saldo < p.colchon ? 'bad' : undefined} note={p.final.usd ? `más ${money(p.final.usd, 'USD', 2)}` : undefined} />
      </Figures>
      <ChartFrame label="Saldo proyectado día a día" table={{ head: ['Día', 'Entra', 'Sale', 'Saldo'], rows: p.dias.map(x => [fechaDia(x.fecha), x.entra ? money(x.entra) : '', x.sale ? money(x.sale) : '', money(x.saldo)]) }}
        legend={[{ label: 'Saldo en RD$ si pagas todo en su fecha', color: 'var(--series-1)', line: true }]}>
        <LineChart data={p.dias} height={250} label={`Saldo proyectado: de ${money(p.dias[0].saldo)} hoy a ${money(p.final.saldo)} el ${fechaCorta(p.final.fecha)}`}
          series={[{ key: 'saldo', color: 'var(--series-1)', step: true, area: true, width: 2.5 }]} notes={notas}
          floor={p.colchon > 0 ? { value: p.colchon, label: `Colchón ${moneyShort(p.colchon)}` } : undefined}
          xTicks={p.dias.map((_, i) => i).filter(i => i % cada === 0 && i < p.dias.length - cada / 2).concat(p.dias.length - 1)} xLabel={(x, i) => (i === 0 ? 'Hoy' : fechaCorta(x.fecha))}
          tip={x => (
            <>
              <p className="mb-1 font-semibold">{mayuscula(fechaDia(x.fecha))}</p>
              {(porFecha.get(x.fecha) || []).slice(0, 5).map((i, k) => <BubbleRow key={k} label={i.nombre} value={`${i.sentido === 'entra' ? '+' : '−'}${bimoneda({ dop: i.dop.saldo, usd: i.usd.saldo })}`} />)}
              {(porFecha.get(x.fecha) || []).length > 5 && <p className="text-ink-3">y {porFecha.get(x.fecha).length - 5} más</p>}
              <BubbleRow strong label="Saldo" value={money(x.saldo)} />
            </>
          )} />
      </ChartFrame>
      <p className="mt-2 text-sm text-ink-3">
        Los pagos en dólares se restan a {money(tasa.usd_dop, 'DOP', 2)} por dólar{tasa.estimada && ' (estimado)'}.
        {pagos.debitos_ocultos.n > 0 && ` Incluye ${bimoneda(pagos.debitos_ocultos)} en ${plural(pagos.debitos_ocultos.n, 'débito', 'débitos')} que no muestras en la agenda.`}
        {efectivo.sin_saldo_inicial > 0 && ` No cuenta ${plural(efectivo.sin_saldo_inicial, 'cuenta', 'cuentas')} sin saldo inicial.`}
      </p>
    </div>
  )
}

// ── Qué atender ─────────────────────────────────────────────────────────────

const NIVEL = { critico: [CircleAlert, 'text-bad', 'Urgente'], aviso: [TriangleAlert, 'text-warn', 'Aviso'], info: [Info, 'text-ink-3', 'Dato'] }

function Atencion({ items }) {
  return (
    <Section title="Por atender">
      {!items.length ? <p className="flex items-center gap-2 text-ink-2"><Check className="size-4.5 text-good" aria-hidden />Todo está al día.</p> : (
        <ul>
          {items.map(i => {
            const [Icono, color, nombre] = NIVEL[i.nivel]
            return (
              <li key={i.clave} className="border-b border-rule last:border-0">
                <Link to={i.href} className="-mx-2 flex gap-3 rounded-sm px-2 py-2.5 hover:bg-sunken">
                  <Icono className={cn('mt-0.5 size-4.5 shrink-0', color)} aria-label={nombre} />
                  <span className="min-w-0"><span className="block font-medium">{i.titulo}</span><span className="block text-sm text-ink-2">{i.detalle}</span></span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </Section>
  )
}

function Efectivo({ e }) {
  const cuentas = [...e.cuentas].sort((a, b) => b.confiable - a.confiable || b.saldo.DOP - a.saldo.DOP)
  return (
    <Section title="En el banco" actions={<Link className="link text-sm" to="/cuentas">Ver cuentas</Link>}>
      {!cuentas.length && <p className="text-ink-2">Todavía no hay cuentas de banco.</p>}
      <ul>
        {cuentas.map(c => (
          <li key={c.id} className="flex items-start justify-between gap-4 border-b border-rule py-2.5 last:border-0">
            <span className="min-w-0">
              <span className="block truncate">{c.nombre}</span>
              <span className="block text-sm text-ink-3">{c.confiable ? `al ${fecha(c.al || c.saldo_inicial?.fecha)}${c.por_confirmar.DOP || c.por_confirmar.USD ? ', más avisos' : ''}` : 'Sin saldo inicial: no se suma'}</span>
            </span>
            {c.confiable ? <TwoCurrency dop={c.saldo.DOP} usd={c.saldo.USD} /> : <Link to="/cuentas" className="link shrink-0 text-sm">Registrar</Link>}
          </li>
        ))}
      </ul>
    </Section>
  )
}

// ── Qué pago y cuándo ───────────────────────────────────────────────────────

function agrupar(items, hoy) {
  const limite = new Date(`${hoy}T00:00:00Z`)
  limite.setUTCDate(limite.getUTCDate() + 7)
  const semana = limite.toISOString().slice(0, 10)
  return [
    ['Vencidos', items.filter(i => i.estado === 'vencida')],
    ['Se debitan solos, falta ver el cargo', items.filter(i => i.estado === 'por_confirmar')],
    ['Próximos 7 días', items.filter(i => i.estado === 'pendiente' && i.vence <= semana)],
    ['Después', items.filter(i => i.estado === 'pendiente' && i.vence > semana)],
  ].filter(([, l]) => l.length)
}

const PRIMEROS = 5

function Agenda({ pagos, horizonte, hoy }) {
  const [todos, setTodos] = useState(false)
  const { toast } = useFeedback()
  const marcar = useAction(({ id, pagada }) => api(`/facturas/periodos/${id}/pagada`, { method: 'PUT', body: { pagada } }), {
    onSuccess: (p, v) => (v.pagada
      ? toast(`${p.nombre} quedó como pagada`, { action: { label: 'Deshacer', run: () => marcar.mutate({ id: v.id, pagada: false }) } })
      : toast(`${p.nombre} volvió a pendiente`)),
  })
  return (
    <Section title="Pagos y cobros" actions={<Link className="link text-sm" to="/pagos">Ver todos</Link>}>
      {!pagos.items.length && <Empty title={`Nada por pagar en ${horizonte} días`} action={<Button to="/pagos">Agregar un pago recurrente</Button>}>Los pagos que se repiten aparecen aquí solos cuando los registras.</Empty>}
      {agrupar(pagos.items, hoy).map(([titulo, lista]) => (
        <div key={titulo} className="mb-5 last:mb-0">
          <h3 className={cn('py-1 text-sm', titulo === 'Vencidos' ? 'text-bad' : 'text-ink-2')}>{titulo}</h3>
          <ul>{(titulo === 'Después' && !todos ? lista.slice(0, PRIMEROS) : lista).map(i => <Pago key={i.id ?? `${i.plantilla_id}-${i.periodo}`} i={i} onPagada={() => marcar.mutate({ id: i.id, pagada: true })} ocupado={marcar.isPending && marcar.variables?.id === i.id} />)}</ul>
          {titulo === 'Después' && lista.length > PRIMEROS && <Button size="sm" variant="ghost" className="mt-2 -ml-2.5" onClick={() => setTodos(t => !t)}>{todos ? 'Mostrar menos' : `Mostrar ${lista.length - PRIMEROS} más, hasta el ${fechaCorta(lista[lista.length - 1].vence)}`}</Button>}
        </div>
      ))}
      {pagos.vencidas_viejas > 0 && <p className="mt-3 text-sm text-ink-2">Hay {plural(pagos.vencidas_viejas, 'pago vencido más viejo', 'pagos vencidos más viejos')} sin resolver. <Link className="link" to="/pagos?estado=vencida">Revisarlos</Link></p>}
    </Section>
  )
}

function Pago({ i, onPagada, ocupado }) {
  const entra = i.sentido === 'entra'
  const minimo = i.clase === 'tarjeta' && (i.dop.minimo || i.usd.minimo) ? `Mínimo ${bimoneda({ dop: i.dop.minimo, usd: i.usd.minimo })}` : null
  const notas = [i.estado === 'vencida' ? enDias(i.dias) : null, i.automatica && 'Débito automático', i.estimada && 'Previsto', i.parcial && `Pagado ${bimoneda({ dop: i.dop.pagado, usd: i.usd.pagado })}`, minimo, i.sin_monto && 'Falta el monto'].filter(Boolean)
  return (
    <li className="grid grid-cols-[3.25rem_minmax(0,1fr)_auto] items-center gap-x-4 border-b border-rule py-2.5 last:border-0 sm:grid-cols-[3.25rem_minmax(0,1fr)_auto_6.5rem]">
      <time dateTime={i.vence} className="flex flex-col leading-tight" title={fechaLarga(i.vence)}>
        <span className="text-xs text-ink-3">{diaSemana(i.vence)}</span>
        <span className="num text-base font-semibold">{diaNumero(i.vence)} {mesCorto(i.vence)}</span>
      </time>
      <span className="min-w-0">
        <Link to={i.id ? `/pagos?factura=${i.id}` : `/pagos?tab=recurrentes&plantilla=${i.plantilla_id}`} className="font-medium hover:underline">{i.nombre}</Link>
        {notas.length > 0 && <span className="block text-sm text-ink-3">{notas.join(' · ')}</span>}
      </span>
      <TwoCurrency dop={i.dop.saldo} usd={i.usd.saldo} className={entra ? 'font-medium text-good' : 'font-medium'} />
      <span className="col-span-3 hidden justify-self-end sm:col-span-1 sm:block">
        {i.id && !entra && <Button size="sm" icon={CalendarCheck} loading={ocupado} onClick={onPagada}>Pagada</Button>}
      </span>
      {i.id && !entra && <Button size="sm" className="col-start-2 mt-2 w-fit sm:hidden" loading={ocupado} onClick={onPagada}>Marcar pagada</Button>}
    </li>
  )
}

// ── Tarjetas ────────────────────────────────────────────────────────────────

function Tarjetas({ tarjetas }) {
  return (
    <Section title="Tarjetas" actions={<Link className="link text-sm" to="/cuentas?tab=tarjetas">Ver detalle</Link>}>
      {!tarjetas.length && <p className="text-ink-2">Todavía no hay tarjetas. Se agregan en Cuentas.</p>}
      <ul>
        {tarjetas.map(t => {
          const pagada = t.dop.restante < 1 && t.usd.restante < 0.01
          const uso = t.dop.limite ? Math.round(((t.dop.restante + t.dop.consumo_despues) / t.dop.limite) * 100) : null
          return (
            <li key={t.cuenta_id} className="border-b border-rule py-3 last:border-0">
              <div className="flex items-start justify-between gap-4">
                <span className="min-w-0"><span className="block truncate font-medium">{t.nombre}</span><span className="block text-sm text-ink-3">{t.corte ? `Corte del ${fecha(t.corte)}` : 'Sin estados todavía'}</span></span>
                {pagada ? <Status tone="good">Pagada</Status> : <TwoCurrency dop={t.dop.restante} usd={t.usd.restante} className="font-medium" />}
              </div>
              <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-4 text-sm text-ink-2">
                {t.vence && !pagada ? <span className={cn(t.dias < 0 && 'text-bad', t.dias >= 0 && t.dias <= 3 && 'text-warn')}>{t.dias < 0 ? 'Venció' : 'Vence'} {enDias(t.dias)}</span> : <span />}
                {(t.dop.consumo_despues > 0 || t.usd.consumo_despues > 0) && <span>Desde el corte {bimoneda({ dop: t.dop.consumo_despues, usd: t.usd.consumo_despues })}</span>}
              </div>
              {uso !== null && (
                <div className="mt-2 flex items-center gap-3 text-sm text-ink-3">
                  <span className="h-1.5 flex-1 overflow-hidden rounded-sm bg-sunken" aria-hidden><span className={cn('block h-full', uso >= 90 ? 'bg-bad' : 'bg-(--series-1)')} style={{ width: `${Math.min(uso, 100)}%` }} /></span>
                  <span className="num">{uso}% de {moneyShort(t.dop.limite)}</span>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </Section>
  )
}

// ── ¿Cómo voy este mes? ─────────────────────────────────────────────────────

function Mes({ mes: m }) {
  const total = m.gasto + m.por_confirmar.gasto
  const hoy = m.ritmo.puntos[m.ritmo.corte - 1]
  const dif = hoy?.habitual ? total - hoy.habitual : null
  const nombre = mesLargo(m.mes)
  const hay = m.ritmo.meses_base > 0
  if (!hay && !total && !m.ingreso) {
    return <Section title={`Gasto de ${nombre}`}><Empty title="Todavía no hay movimientos" action={<Button to="/cuentas?tab=subir">Subir un estado de cuenta</Button>}>Llegan solos con los correos del banco, o puedes subir un estado.</Empty></Section>
  }
  const frase = dif === null ? 'Todavía no hay meses anteriores para comparar.'
    : Math.abs(dif) < hoy.habitual * 0.03 ? `Vas igual que siempre a esta altura del mes (${money(hoy.habitual)}).`
      : `Vas ${money(Math.abs(dif))} ${dif > 0 ? 'por encima' : 'por debajo'} de lo habitual a esta altura del mes.`
  return (
    <Section title={`Gasto de ${nombre}`} actions={<Link className="link text-sm" to={`/analisis?mes=${m.mes}`}>Analizar</Link>}>
      <p className="mt-1 mb-4 text-ink-2">{frase}</p>
      <Figures className="mb-5">
        <Figure label="Gastado hasta hoy" value={money(total)} note={m.por_confirmar.gasto > 0 ? `${money(m.por_confirmar.gasto)} por confirmar` : 'confirmado por estados'} />
        <Figure label="Ha entrado" value={money(m.ingreso)} note={m.habitual.ingreso ? `habitual ${moneyShort(m.habitual.ingreso)} al mes` : undefined} />
        <Figure label="Balance" value={money(m.ingreso - total)} tone={m.ingreso - total < 0 ? 'bad' : undefined} note={m.ingreso > 0 && m.ingreso >= total ? `${pct(((m.ingreso - total) / m.ingreso) * 100)} de lo que entró` : undefined} />
        <Figure label="Un mes habitual" value={money(m.habitual.gasto)} note={hay ? `promedio de ${plural(m.habitual.meses, 'mes', 'meses')}` : undefined} />
      </Figures>
      <ChartFrame label={`Gasto acumulado de ${nombre}`} legend={[{ label: mayuscula(nombre), color: 'var(--series-1)', line: true }, hay && { label: 'Habitual', color: 'var(--ink-3)', dash: '4 4' }].filter(Boolean)}
        table={{ head: ['Día', 'Confirmado', 'Con avisos', 'Habitual'], rows: m.ritmo.puntos.map(p => [p.dia, money(p.gasto), money(p.con_avisos), money(p.habitual)]) }}>
        <LineChart data={m.ritmo.puntos} height={220} label={`Gasto acumulado: ${money(total)} hasta hoy, contra ${money(hoy?.habitual)} habitual`}
          series={[hay && { key: 'habitual', color: 'var(--ink-3)', dash: '4 4', width: 1.75 }, { key: 'con_avisos', color: 'var(--series-1)', width: 2.5 }].filter(Boolean)}
          notes={[{ index: m.ritmo.corte - 1, value: total, text: money(total), color: 'var(--series-1)' }]}
          xTicks={[0, 7, 14, 21, m.ritmo.puntos.length - 1]} xLabel={p => `${p.dia} ${mesCorto(m.mes)}`}
          tip={p => (
            <>
              <p className="mb-1 font-semibold">{p.dia} de {nombre}</p>
              {p.con_avisos !== null && <BubbleRow color="var(--series-1)" label="Gastado" value={money(p.con_avisos)} />}
              {p.con_avisos !== null && p.con_avisos > p.gasto && <BubbleRow label="de eso, por confirmar" value={money(p.con_avisos - p.gasto)} />}
              {hay && <BubbleRow color="var(--ink-3)" label="Habitual" value={money(p.habitual)} />}
            </>
          )} />
      </ChartFrame>
    </Section>
  )
}

function Rubros({ mes: m }) {
  const items = m.rubros.filter(r => r.total + r.por_confirmar > 0).slice(0, 8)
  const mes = m.mes
  return (
    <Section title="En qué se va" actions={<Link className="link text-sm" to={`/analisis?tab=categorias&desde=${mes}&hasta=${mes}`}>Ver todo</Link>}>
      {!items.length ? <p className="text-ink-2">Aún no hay gastos este mes.</p> : (
        <>
          <p className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-3">
            <span className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-sm bg-(--series-1) opacity-45" aria-hidden />Por confirmar</span>
            {m.habitual.meses > 0 && <span className="flex items-center gap-1.5"><span className="h-3.5 w-0.5 bg-ink" aria-hidden />Mes habitual completo</span>}
          </p>
          <BarList targetLabel="Mes habitual" items={items.map(r => {
            const sum = r.total + r.por_confirmar
            const pasa = r.presupuesto && sum > r.presupuesto
            return {
              key: r.rubro_id ?? 'ninguna', label: r.nombre, value: r.total, extra: r.por_confirmar, target: r.habitual, tone: pasa ? 'bad' : undefined,
              note: pasa ? <span className="text-bad">{money(sum - r.presupuesto)} sobre el presupuesto</span> : null,
              to: `/movimientos?categoria=${r.rubro_id ?? 'ninguna'}&tipo=gasto&desde=${mes}&hasta=${mes}&avisos=1`,
            }
          })} />
        </>
      )}
    </Section>
  )
}

// ── Cobros ──────────────────────────────────────────────────────────────────

/** Facturas por cobrar en Odoo. No se suman a la proyección: nadie garantiza la fecha. */
function Cobros() {
  const q = useApi('/inicio/cobros', undefined, { staleTime: 10 * 60_000, retry: false })
  const refrescar = useAction(() => api('/inicio/cobros', { params: { refrescar: 1 } }), { ok: 'Cobros actualizados' })
  if (q.isError && q.error.status === 404) return null
  if (q.data && !q.data.configurado) return null
  return (
    <Section className="order-5" title="Por cobrar" actions={<Button size="sm" variant="ghost" className="-mr-2.5" icon={RefreshCw} loading={refrescar.isPending} onClick={() => refrescar.mutate()}>Actualizar</Button>}
      note={q.data?.al && `Desde Odoo, ${haceCuanto(q.data.al)}. No se suma a la proyección.`}>
      {q.isError ? <ErrorState error={q.error} onRetry={q.refetch} /> : !q.data ? <Skeleton rows={3} /> : !q.data.facturas.length ? <p className="text-ink-2">No hay facturas por cobrar.</p> : (
        <ul>
          {q.data.aviso && <li className="pb-1 text-sm text-warn">{q.data.aviso}</li>}
          {q.data.facturas.map(f => (
            <li key={f.id} className="flex items-start justify-between gap-4 border-b border-rule py-2.5 last:border-0">
              <span className="min-w-0"><span className="block truncate font-medium">{f.cliente}</span><span className={cn('block text-sm', f.dias < 0 ? 'text-bad' : 'text-ink-3')}>{f.numero}{f.vence && ` · ${f.dias < 0 ? 'venció' : 'vence'} ${enDias(f.dias)}`}</span></span>
              <span className="num font-medium">{money(f.saldo, f.moneda, f.moneda === 'USD' ? 2 : 0)}{f.moneda !== 'DOP' && f.moneda !== 'USD' && <Tag>{f.moneda}</Tag>}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
