import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Pencil, Scale } from 'lucide-react'
import { fecha, money, plural } from '@/lib/format'
import { useAccounts, useApi } from '@/lib/queries'
import DataTable from '@/components/DataTable'
import { TwoCurrency } from '@/components/ui/Amount'
import Button from '@/components/ui/Button'
import { Async, Empty } from '@/components/ui/Feedback'
import { Menu } from '@/components/ui/Menu'
import { Figure, Figures, Section } from '@/components/ui/Page'
import { useAccionesDeCuenta } from './acciones'
import CuentaSheet from './CuentaSheet'
import SaldoSheet from './SaldoSheet'

/** Un par RD$/US$ con signo; vacío si no hay nada que sumar. */
export function Cambio({ par }) {
  if (!par.DOP && !par.USD) return <span className="text-ink-3">—</span>
  const con = (v, m) => `${v > 0 ? '+' : ''}${money(v, m, m === 'USD' ? 2 : 0)}`
  return <span className="num inline-flex flex-col items-end">{!!par.DOP && <span>{con(par.DOP, 'DOP')}</span>}{!!par.USD && <span className={par.DOP ? 'text-sm text-ink-2' : undefined}>{con(par.USD, 'USD')}</span>}</span>
}

export default function Saldos() {
  const q = useApi('/cuentas/saldos')
  const { cuentas, query } = useAccounts()
  const tarjetas = (useApi('/cuentas/tarjetas').data?.tarjetas || []).filter(t => t.corte)
  const debes = m => tarjetas.reduce((s, t) => s + t[m].restante + t[m].consumo_despues, 0)
  const ir = useNavigate()
  const acciones = useAccionesDeCuenta()
  const [saldoDe, setSaldoDe] = useState(null)
  const [editando, setEditando] = useState(null)
  const porId = new Map(cuentas.map(c => [c.id, c]))

  return (
    <Async query={query.data ? q : query} rows={8}>
      {d => {
        const filas = d.cuentas.filter(s => porId.has(s.id)).map(s => ({ ...porId.get(s.id), ...s }))
        const activas = filas.filter(c => c.activa && (c.terminales.length || c.confiable || !c.hijas))
        const sinSaldo = activas.filter(c => !c.confiable)
        const conSaldo = activas.filter(c => c.confiable)
        const grupos = filas.filter(c => c.activa && !activas.includes(c))
        const archivadas = filas.filter(c => !c.activa)
        const menu = c => [
          { label: c.confiable ? 'Corregir saldo' : 'Registrar saldo', icon: Scale, onSelect: () => setSaldoDe(c) }, { label: 'Editar cuenta', icon: Pencil, onSelect: () => setEditando(c) }, ...acciones(c),
        ]
        return (
          <div className="flex flex-col gap-10">
            {sinSaldo.length > 0 && (
              <Section title={sinSaldo.length === 1 ? 'Falta el saldo de una cuenta' : `Falta el saldo de ${sinSaldo.length} cuentas`} note={`Hasta registrarlo no ${sinSaldo.length === 1 ? 'cuenta' : 'cuentan'} en Inicio.`}>
                <ul>
                  {sinSaldo.map((c, i) => (
                    <li key={c.id} className="flex items-center justify-between gap-4 border-b border-rule py-3 last:border-0">
                      <span className="min-w-0">
                        <Link to={`/cuentas?cuenta=${c.id}`} className="block font-medium hover:underline">{c.nombre}</Link>
                        <span className="block text-sm text-ink-3">{c.n_movimientos ? `${plural(c.n_movimientos, 'movimiento', 'movimientos')}, el último del ${fecha(c.al)}` : 'Todavía sin movimientos'}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        <Button variant={i === 0 ? 'primary' : 'secondary'} size="sm" onClick={() => setSaldoDe(c)}>Registrar saldo</Button>
                        <Menu label={`Más acciones de ${c.nombre}`} items={menu(c).slice(1)} />
                      </span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            {!activas.length && <Empty title="Todavía no hay cuentas de banco">Agrega la primera y escribe cuánto tiene. Con eso Inicio te dice si te alcanza.</Empty>}

            {conSaldo.length > 0 && (
              <>
                <Figures className="mb-8 md:max-lg:grid-cols-2">
                  <Figure label="En el banco" value={money(d.total.DOP)} note={plural(conSaldo.length, 'cuenta', 'cuentas')} />
                  {(d.total.USD !== 0 || conSaldo.some(c => c.moneda === 'USD')) && <Figure label="En dólares" value={money(d.total.USD, 'USD', 2)} note="No se suma a los pesos" />}
                  {tarjetas.length > 0 && <Figure label="Si pagaras las tarjetas" value={money(d.total.DOP - debes('dop'))} note={`les debes ${money(debes('dop'))}${debes('usd') > 0.005 ? ` y ${money(debes('usd'), 'USD', 2)}` : ''}, con lo de después del corte`} />}
                </Figures>
                <DataTable label="Saldo de cada cuenta" data={conSaldo} onRowClick={c => ir(`/cuentas?cuenta=${c.id}`)} columns={[
                  { id: 'nombre', header: 'Cuenta', accessorKey: 'nombre', meta: { mobile: 'title', wrap: true, width: 'w-full' }, cell: x => <span className="font-medium">{x.getValue()}</span> },
                  { id: 'al', header: 'Al día', accessorFn: c => c.al || c.saldo_inicial.fecha, cell: x => <span className="num"><span className="fila-tabla:hidden">Al </span>{fecha(x.getValue())}</span> },
                  { id: 'inicial', header: 'Saldo inicial', accessorFn: c => c.saldo_inicial.monto, meta: { align: 'right', mobile: 'hide', width: 'min-w-36' }, cell: x => { const { monto, fecha: f } = x.row.original.saldo_inicial; return <span className="num inline-flex flex-col items-end"><span>{money(monto, x.row.original.moneda, x.row.original.moneda === 'USD' ? 2 : 0)}</span><span className="text-sm text-ink-3">{fecha(f)}</span></span> } },
                  { id: 'movido', header: 'Movimientos', accessorFn: c => c.movido.DOP, meta: { align: 'right', mobile: 'hide', width: 'min-w-36' }, cell: x => <span className="inline-flex flex-col items-end"><Cambio par={x.row.original.movido} />{x.row.original.n_movimientos > 0 && <span className="num text-sm text-ink-3">{plural(x.row.original.n_movimientos, 'línea', 'líneas')}</span>}</span> },
                  { id: 'avisos', header: 'Por confirmar', accessorFn: c => (c.n_avisos ? c.por_confirmar.DOP : null), meta: { align: 'right', width: 'min-w-36' }, cell: x => <span className="inline-flex items-baseline gap-1.5 fila-tabla:block"><span className="fila-tabla:hidden">Por confirmar</span><Cambio par={x.row.original.por_confirmar} /></span> },
                  { id: 'saldo', header: 'Saldo', accessorFn: c => c.saldo.DOP, meta: { align: 'right', mobile: 'value', width: 'min-w-36' }, cell: x => <TwoCurrency dop={x.row.original.saldo.DOP} usd={x.row.original.saldo.USD} className="font-semibold" /> },
                  { id: 'acciones', header: '', enableSorting: false, meta: { mobile: 'hide' }, cell: x => <Menu label={`Más acciones de ${x.row.original.nombre}`} items={menu(x.row.original)} /> },
                ]} />
              </>
            )}

            {[['Grupos', grupos], ['Archivadas', archivadas]].map(([titulo, lista]) => lista.length > 0 && (
              <Section key={titulo} title={titulo}>
                <ul>
                  {lista.map(c => (
                    <li key={c.id} className="flex items-center justify-between gap-4 border-b border-rule py-2 last:border-0">
                      <span className="min-w-0"><Link to={`/cuentas?cuenta=${c.id}`} className="block text-ink-2 hover:underline">{c.nombre}</Link>{c.hijas > 0 && <span className="block text-sm text-ink-3">Agrupa {plural(c.hijas, 'cuenta', 'cuentas')}</span>}</span>
                      <Menu label={`Acciones de ${c.nombre}`} items={menu(c).slice(1)} />
                    </li>
                  ))}
                </ul>
              </Section>
            ))}
            {saldoDe && <SaldoSheet cuenta={saldoDe} onClose={() => setSaldoDe(null)} />}
            {editando && <CuentaSheet cuenta={editando} onClose={() => setEditando(null)} />}
          </div>
        )
      }}
    </Async>
  )
}
