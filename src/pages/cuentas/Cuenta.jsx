import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Pencil } from 'lucide-react'
import { fecha, fechaCorta, fechaDia, mayuscula, money, moneyShort, plural } from '@/lib/format'
import { useApi } from '@/lib/queries'
import ChartFrame, { BubbleRow } from '@/components/charts/ChartFrame'
import LineChart from '@/components/charts/LineChart'
import FilterBreadcrumb from '@/components/FilterBreadcrumb'
import TransactionsTable from '@/components/TransactionsTable'
import Button from '@/components/ui/Button'
import { Async } from '@/components/ui/Feedback'
import { Menu } from '@/components/ui/Menu'
import { PageHeader, Section } from '@/components/ui/Page'
import { Tag } from '@/components/ui/Status'
import { useAccionesDeCuenta } from './acciones'
import CuentaSheet from './CuentaSheet'
import { Cambio } from './Saldos'
import SaldoSheet from './SaldoSheet'
import Tarjeta from './Tarjeta'

/** El detalle de una cuenta (?cuenta=ID). Una tarjeta tiene su propia vista. */
export default function Cuenta({ id }) {
  const q = useApi(`/cuentas/${id}`)
  return (
    <>
      {q.isError && <FilterBreadcrumb items={[{ label: 'Cuentas', to: '/cuentas' }, { label: 'Cuenta' }]} />}
      <Async query={q} rows={8}>{d => (d.tarjeta ? <Tarjeta d={d} /> : <DeBanco d={d} />)}</Async>
    </>
  )
}

/** Encabezado común de cuentas y tarjetas: dónde estoy, nombre y acciones. */
export function Cabecera({ cuenta: c, seccion, lead, children }) {
  const acciones = useAccionesDeCuenta(seccion.to)
  const [editar, setEditar] = useState(false)
  return (
    <>
      <FilterBreadcrumb items={[{ label: 'Cuentas', to: '/cuentas' }, seccion.to !== '/cuentas' && seccion, { label: c.nombre }]} />
      <PageHeader title={c.nombre} lead={<>{lead}{!c.activa && <Tag className="ml-2">Archivada</Tag>}</>}
        actions={<>{children}<Menu label="Más acciones" items={[{ label: 'Editar cuenta', icon: Pencil, onSelect: () => setEditar(true) }, ...acciones(c)]} /></>} />
      {editar && <CuentaSheet cuenta={c} onClose={() => setEditar(false)} />}
    </>
  )
}

function DeBanco({ d }) {
  const { cuenta: c, saldo: s, evolucion } = d
  const [registrar, setRegistrar] = useState(false)
  const datos = [c.banco_nombre, c.numero_cuenta, c.moneda === 'USD' && 'en dólares'].filter(Boolean).join(' · ')
  const desde = s.saldo_inicial?.fecha
  return (
    <div>
      <Cabecera cuenta={c} seccion={{ label: 'Saldos', to: '/cuentas' }} lead={datos}>
        <Button variant={s.confiable ? 'secondary' : 'primary'} onClick={() => setRegistrar(true)}>{s.confiable ? 'Corregir saldo' : 'Registrar saldo'}</Button>
      </Cabecera>
      <div className="mb-12 grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="order-2 min-w-0 lg:order-1">
          {!s.confiable ? (
            <p className="max-w-prose text-ink-2">Falta un saldo conocido. {c.nombre} no cuenta en Inicio, y la suma de sus movimientos no es lo que tiene.</p>
          ) : evolucion.length > 1 && (
            <ChartFrame label={`Saldo de ${c.nombre}`} legend={[{ label: `Saldo al cierre, desde el ${fecha(evolucion[0].fecha)}`, color: 'var(--series-1)', line: true }]}
              table={{ head: ['Día', 'Cambio', 'Saldo'], rows: evolucion.filter(p => p.cambio).reverse().map(p => [fechaDia(p.fecha), money(p.cambio, c.moneda, 2), money(p.saldo, c.moneda, 2)]) }}>
              <LineChart data={evolucion} height={260} label={`Saldo de ${money(evolucion[0].saldo, c.moneda)} a ${money(s.saldo[c.moneda], c.moneda)}`} format={v => (Math.abs(v) < 10_000 ? money : moneyShort)(v, c.moneda)}
                series={[{ key: 'saldo', color: 'var(--series-1)', step: true, area: true, width: 2.5 }]} xLabel={(p, i) => (i === evolucion.length - 1 ? 'Hoy' : fechaCorta(p.fecha))}
                tip={p => <><p className="mb-1 font-semibold">{mayuscula(fechaDia(p.fecha))}</p>{!!p.cambio && <BubbleRow label={p.cambio > 0 ? 'Entró' : 'Salió'} value={money(Math.abs(p.cambio), c.moneda, 2)} />}<BubbleRow strong label="Saldo" value={money(p.saldo, c.moneda, 2)} /></>} />
            </ChartFrame>
          )}
        </div>
        <div className="order-1 lg:order-2"><Desglose c={c} s={s} /></div>
      </div>
      <Section title="Movimientos" note={s.confiable ? `Desde el saldo inicial, ${fecha(desde)}` : undefined}>
        <TransactionsTable filters={{ cuenta: c.id, desde, avisos: 1 }} limit={25} />
      </Section>
      {registrar && <SaldoSheet cuenta={c} onClose={() => setRegistrar(false)} />}
    </div>
  )
}

/** La resta completa, para poder comprobarla con la app del banco al lado. */
function Desglose({ c, s }) {
  const filas = s.confiable ? [
    [`Saldo inicial`, `al empezar el ${fecha(s.saldo_inicial.fecha)}`, <span key="v" className="num">{money(s.saldo_inicial.monto, c.moneda, 2)}</span>],
    ['Movimientos', plural(s.n_movimientos, 'línea', 'líneas'), <Exacto key="v" par={s.movido} />],
    ['Por confirmar', s.n_avisos ? plural(s.n_avisos, 'aviso del banco', 'avisos del banco') : 'sin avisos pendientes', <Exacto key="v" par={s.por_confirmar} />],
  ] : []
  return (
    <Section title={s.confiable ? 'Saldo de hoy' : 'Sin saldo inicial'}>
      {s.confiable && <p className="figure mt-1 mb-4 text-2xl">{[(s.saldo.DOP || !s.saldo.USD) && c.moneda === 'DOP' && money(s.saldo.DOP, 'DOP', 2), (s.saldo.USD || c.moneda === 'USD') && money(s.saldo.USD, 'USD', 2), c.moneda === 'USD' && s.saldo.DOP && money(s.saldo.DOP, 'DOP', 2)].filter(Boolean).map((t, i) => <span key={t} className={i ? 'block text-lg text-ink-2' : 'block'}>{t}</span>)}</p>}
      {filas.map(([k, nota, v]) => (
        <div key={k} className="flex items-start justify-between gap-4 border-b border-rule py-2.5">
          <span><span className="block">{k}</span><span className="block text-sm text-ink-3">{nota}</span></span>{v}
        </div>
      ))}
      <p className="mt-3 text-sm text-ink-3">
        {s.al ? `Último movimiento, ${fecha(s.al)}. ` : ''}Llegan como {c.terminales.length ? <Link className="link" to="/cuentas?tab=terminales">{c.terminales.join(', ')}</Link> : <Link className="link" to="/cuentas?tab=terminales">ningún terminal: asígnale uno</Link>}.
        {s.avisos_omitidos > 0 && <> No {s.avisos_omitidos === 1 ? 'suma un aviso' : `suman ${s.avisos_omitidos} avisos`} de fechas que ya cubre un estado: <Link className="link" to="/sistema?tab=conciliacion">revisar</Link>.</>}
      </p>
    </Section>
  )
}
function Exacto({ par }) {
  if (!par.DOP && !par.USD) return <span className="text-ink-3">—</span>
  if (!par.USD || !par.DOP) { const m = par.DOP ? 'DOP' : 'USD'; return <span className="num">{par[m] > 0 && '+'}{money(par[m], m, 2)}</span> }
  return <Cambio par={par} />
}
