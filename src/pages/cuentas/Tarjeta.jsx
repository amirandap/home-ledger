import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { SlidersHorizontal } from 'lucide-react'
import { api } from '@/lib/api'
import { enDias, fecha, mesCorto, mesLargo, mayuscula, money, numero } from '@/lib/format'
import { useAction } from '@/lib/queries'
import ChartFrame, { BubbleRow } from '@/components/charts/ChartFrame'
import ColumnChart from '@/components/charts/ColumnChart'
import DataTable from '@/components/DataTable'
import TransactionsTable from '@/components/TransactionsTable'
import { TwoCurrency } from '@/components/ui/Amount'
import Button from '@/components/ui/Button'
import { Sheet } from '@/components/ui/Dialog'
import { Empty } from '@/components/ui/Feedback'
import { Field, Input } from '@/components/ui/Field'
import { Figure, Figures, Section } from '@/components/ui/Page'
import Status from '@/components/ui/Status'
import { Cabecera } from './Cuenta'
import EstadoSheet from './EstadoSheet'
import { escribirMonto, leerMonto } from './monto'
import { Barra, pagada, usoPct } from './Tarjetas'

const TAB = { label: 'Tarjetas', to: '/cuentas?tab=tarjetas' }
const estadoDe = id => `/cuentas?tab=estados&estado=${id}`
/** El consumo nuevo empieza el día después del corte. */
const diaDespues = iso => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10) }

export default function Tarjeta({ d }) {
  const { cuenta: c, tarjeta: t } = d
  const ir = useNavigate()
  const [hoja, setHoja] = useState(null)
  const manual = ['dop', 'usd'].filter(m => t[m].manual)
  const desde = t.corte && diaDespues(t.corte)
  const grafico = t.cortes.slice(0, 12).reverse()
  const quitar = useAction(() => api(`/cuentas/${c.id}/balance`, { method: 'PUT', body: Object.fromEntries(manual.map(m => [m, null])) }), { ok: 'Balance puesto a mano quitado' })
  const dos = (dop, usd) => (!dop && usd ? [money(usd, 'USD', 2)] : [money(dop), usd ? `más ${money(usd, 'USD', 2)}` : undefined])
  const conBalance = !!t.corte || manual.length > 0
  const [porPagar, porPagarUsd] = dos(t.dop.restante, t.usd.restante)
  const [consumo, consumoUsd] = dos(t.dop.consumo_despues, t.usd.consumo_despues)

  return (
    <div className="flex flex-col gap-12">
      <div>
        <Cabecera cuenta={c} seccion={TAB} lead={[c.banco_nombre, t.terminal, t.corte && `corte del ${fecha(t.corte)}`].filter(Boolean).join(' · ')}>
          <Button onClick={() => setHoja('balance')}>{conBalance ? 'Corregir balance' : 'Poner balance'}</Button>
          <Button icon={SlidersHorizontal} onClick={() => setHoja('config')}>Límite y fechas</Button>
        </Cabecera>
        <Figures className="md:max-lg:grid-cols-2">
          <Figure label="Por pagar" value={!conBalance ? '—' : pagada(t) ? <Status tone="good" className="text-lg">Pagada</Status> : porPagar} note={pagada(t) ? undefined : porPagarUsd} />
          <Figure label="Vence" value={t.vence ? fecha(t.vence) : '—'} tone={t.dias < 0 && !pagada(t) ? 'bad' : undefined}
            note={t.periodo_id ? <Link className="link" to={`/pagos?factura=${t.periodo_id}`}>{pagada(t) ? 'Ver en Pagos' : `${enDias(t.dias)}, ver en Pagos`}</Link> : t.vence ? enDias(t.dias) : 'Sale del próximo estado'} />
          <Figure label="Pago mínimo" value={t.dop.minimo === null ? '—' : money(t.dop.minimo)} note={t.usd.minimo ? `más ${money(t.usd.minimo, 'USD', 2)}` : undefined} />
          <Figure label="Desde el corte" value={consumo} note={consumoUsd || 'Entra en el próximo estado'} />
        </Figures>
        {manual.length > 0 && <p className="mt-4 text-sm text-ink-2">El balance {manual.length === 2 ? '' : manual[0] === 'dop' ? 'en RD$ ' : 'en US$ '}lo pusiste a mano el {fecha(t[manual[0]].manual_fecha)}. Vale hasta el próximo corte. <button type="button" className="link" onClick={() => quitar.mutate()}>Quitar</button></p>}
        <Limites t={t} onConfig={() => setHoja('config')} />
      </div>

      <Section title="Cortes" note={t.cortes.length ? undefined : 'Cada estado de cuenta agrega uno.'}>
        {!t.cortes.length ? <Empty title="Todavía no hay estados de esta tarjeta" action={<Button to="/cuentas?tab=subir">Subir un estado</Button>} /> : (
          <div className="grid gap-x-12 gap-y-6 lg:grid-cols-2">
            {grafico.length > 2 && (
              <ChartFrame label="Balance de cada corte en RD$" table={{ head: ['Corte', 'RD$', 'US$'], rows: t.cortes.map(x => [fecha(x.corte), money(x.dop.balance, 'DOP', 2), money(x.usd.balance, 'USD', 2)]) }} legend={[{ label: 'Balance al corte en RD$', color: 'var(--series-1)' }]}>
                <ColumnChart data={grafico.map(x => ({ ...x, monto: x.dop.balance }))} height={240} series={[{ key: 'monto', color: 'var(--series-1)' }]} xLabel={x => mesCorto(x.mes)} onSelect={x => ir(estadoDe(x.archivo_id))} label="Balance de los últimos cortes"
                  tip={x => <><p className="mb-1 font-semibold">{mayuscula(mesLargo(x.mes, true))}</p><BubbleRow label="Balance" value={money(x.dop.balance, 'DOP', 2)} />{!!x.usd.balance && <BubbleRow label="en dólares" value={money(x.usd.balance, 'USD', 2)} />}<BubbleRow label="Pagado" value={money(x.dop.pagado, 'DOP', 2)} /></>} />
              </ChartFrame>
            )}
            <DataTable label="Cortes" data={t.cortes} getRowId={x => String(x.archivo_id)} pageSize={8} onRowClick={x => ir(estadoDe(x.archivo_id))} columns={[
              { id: 'corte', header: 'Corte', accessorKey: 'corte', meta: { mobile: 'title' }, cell: x => <span className="num font-medium">{fecha(x.getValue())}</span> },
              { id: 'estado', header: 'Pago', enableSorting: false, accessorFn: () => 'x', meta: { width: 'w-full' }, cell: x => <EstadoDeCorte x={x.row.original} actual={x.row.original.archivo_id === t.archivo_id} t={t} /> },
              { id: 'balance', header: 'Balance', accessorFn: x => x.dop.balance, meta: { align: 'right', mobile: 'value' }, cell: x => <TwoCurrency dop={x.row.original.dop.balance} usd={x.row.original.usd.balance} /> },
            ]} />
          </div>
        )}
      </Section>

      {desde && (
        <Section title="Desde el corte" note={`Del ${fecha(desde)} a hoy`}>
          <TransactionsTable filters={{ cuenta: c.id, desde, avisos: 1 }} limit={25} empty={<Empty title="Nada nuevo desde el corte">Los consumos aparecen aquí cuando el banco los avisa.</Empty>} />
        </Section>
      )}

      {hoja === 'config' && <ConfigSheet c={c} t={t} onClose={() => setHoja(null)} />}
      {hoja === 'balance' && (t.archivo_id ? <EstadoSheet id={t.archivo_id} onClose={() => setHoja(null)} /> : <BalanceSheet c={c} t={t} onClose={() => setHoja(null)} />)}
    </div>
  )
}

/** Lo que quedó sin pagar de un corte viejo ya viene dentro del siguiente. */
function EstadoDeCorte({ x, actual, t }) {
  const falta = { dop: x.dop.restante >= 1 ? x.dop.restante : 0, usd: x.usd.restante >= 0.01 ? x.usd.restante : 0 }
  if (!falta.dop && !falta.usd) return <Status tone="good">Pagado</Status>
  const cuanto = [falta.dop && money(falta.dop), falta.usd && money(falta.usd, 'USD', 2)].filter(Boolean).join(' + ')
  if (actual) return <Status tone={t.dias < 0 ? 'bad' : 'wait'}>{t.dias < 0 ? 'Vencido' : 'Por pagar'}</Status>
  return <span className="text-sm text-ink-2">Pasó {cuanto} al siguiente</span>
}

function Limites({ t, onConfig }) {
  const lados = [['dop', 'DOP'], ['usd', 'USD']].filter(([k]) => t[k].limite)
  if (!lados.length) return <p className="mt-6 text-sm text-ink-2">Falta el límite para saber cuánto te queda disponible. <button type="button" className="link" onClick={onConfig}>Ponerlo</button></p>
  return (
    <div className="mt-8 grid gap-x-12 gap-y-4 sm:grid-cols-2">
      {lados.map(([k, m]) => {
        const pct = usoPct(t[k])
        return (
          <div key={k}>
            <p className="mb-2 flex items-baseline justify-between gap-4 text-sm"><span className="text-ink-2">{pct === null ? 'Límite' : <>Disponible <b className="num font-semibold text-ink">{money(t[k].disponible, m)}</b></>}</span><span className="num text-ink-3">{pct !== null && `${numero(pct)}% usado de `}{money(t[k].limite, m)}</span></p>
            {pct !== null && <Barra pct={pct} />}
          </div>
        )
      })}
    </div>
  )
}

function ConfigSheet({ c, t, onClose }) {
  const [v, setV] = useState({ limite_rd: escribirMonto(t.dop.limite), limite_us: escribirMonto(t.usd.limite), dia_corte: t.dia_corte ?? '', dia_pago: t.dia_pago ?? '' })
  const poner = k => e => setV(x => ({ ...x, [k]: e.target.value }))
  const malMonto = k => { const n = leerMonto(v[k]); return n !== null && !(n >= 0) ? 'Escribe solo el número' : null }
  const malDia = k => (v[k] !== '' && !(Number.isInteger(Number(v[k])) && v[k] >= 1 && v[k] <= 31) ? 'Un día del 1 al 31' : null)
  const mal = malMonto('limite_rd') || malMonto('limite_us') || malDia('dia_corte') || malDia('dia_pago')
  const guardar = useAction(() => api(`/cuentas/${c.id}/tarjeta`, { method: 'PUT', body: { limite_rd: leerMonto(v.limite_rd), limite_us: leerMonto(v.limite_us), dia_corte: v.dia_corte === '' ? null : Number(v.dia_corte), dia_pago: v.dia_pago === '' ? null : Number(v.dia_pago) } }), { ok: 'Tarjeta guardada', onSuccess: onClose })
  return (
    <Sheet open onClose={onClose} title={`Límite y fechas de ${c.nombre}`} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="config" disabled={!!mal} loading={guardar.isPending}>Guardar</Button></>}>
      <form id="config" className="grid grid-cols-2 gap-x-4 gap-y-5" onSubmit={e => { e.preventDefault(); if (!mal) guardar.mutate() }}>
        <Field label="Límite en RD$" error={malMonto('limite_rd')}><Input value={v.limite_rd} onChange={poner('limite_rd')} inputMode="decimal" className="num" /></Field>
        <Field label="Límite en US$" error={malMonto('limite_us')}><Input value={v.limite_us} onChange={poner('limite_us')} inputMode="decimal" className="num" /></Field>
        <Field label="Día de corte" error={malDia('dia_corte')} hint="Para saber cuándo toca el próximo estado."><Input value={v.dia_corte} onChange={poner('dia_corte')} inputMode="numeric" className="num" /></Field>
        <Field label="Día de pago" error={malDia('dia_pago')}><Input value={v.dia_pago} onChange={poner('dia_pago')} inputMode="numeric" className="num" /></Field>
      </form>
    </Sheet>
  )
}

/** Solo para tarjetas sin ningún estado: con estado se corrige el estado. */
function BalanceSheet({ c, t, onClose }) {
  const [v, setV] = useState({ dop: t.dop.manual ? escribirMonto(t.dop.balance) : '', usd: t.usd.manual ? escribirMonto(t.usd.balance) : '' })
  const mal = k => (Number.isNaN(leerMonto(v[k])) ? 'Escribe solo el número' : null)
  const guardar = useAction(() => api(`/cuentas/${c.id}/balance`, { method: 'PUT', body: { dop: leerMonto(v.dop), usd: leerMonto(v.usd) } }), { ok: 'Balance guardado', onSuccess: onClose })
  return (
    <Sheet open onClose={onClose} title={`Balance de ${c.nombre}`} description="Lo que debes hoy. Vale hasta que llegue el primer estado."
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="balance" disabled={!!(mal('dop') || mal('usd'))} loading={guardar.isPending}>Guardar</Button></>}>
      <form id="balance" className="grid grid-cols-2 gap-4" onSubmit={e => { e.preventDefault(); if (!mal('dop') && !mal('usd')) guardar.mutate() }}>
        {[['dop', 'RD$'], ['usd', 'US$']].map(([k, s]) => <Field key={k} label={`Debes en ${s}`} error={mal(k)}><Input value={v[k]} onChange={e => setV(x => ({ ...x, [k]: e.target.value }))} inputMode="decimal" className="num" autoFocus={k === 'dop'} /></Field>)}
      </form>
    </Sheet>
  )
}
