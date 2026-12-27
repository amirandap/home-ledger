import { useNavigate } from 'react-router-dom'
import { cn } from '@/lib/cn'
import { enDias, fecha, money, numero } from '@/lib/format'
import { useApi } from '@/lib/queries'
import DataTable from '@/components/DataTable'
import { TwoCurrency } from '@/components/ui/Amount'
import { Async, Empty } from '@/components/ui/Feedback'
import { Figure, Figures } from '@/components/ui/Page'
import Status from '@/components/ui/Status'

export const pagada = t => t.dop.restante < 1 && t.usd.restante < 0.01
/** Parte del límite que está usada, contando lo consumido después del corte. */
export const usoPct = l => (l.limite && l.disponible !== null ? Math.round(((l.limite - l.disponible) / l.limite) * 100) : null)

export function Vence({ t }) {
  if (!t.corte) return <span className="text-ink-3">Sin estados</span>
  if (pagada(t)) return <Status tone="good">Pagada</Status>
  if (!t.vence) return <span className="text-ink-3">Sin fecha</span>
  return <span className={cn('num', t.dias < 0 ? 'font-medium text-bad' : t.dias <= 3 && 'font-medium text-warn')}>{t.dias < 0 ? 'Venció ' : 'Vence '}{enDias(t.dias)}</span>
}

export function Barra({ pct, className }) {
  return <span className={cn('block h-1.5 overflow-hidden rounded-sm bg-sunken', className)} aria-hidden><span className={cn('block h-full', pct >= 90 ? 'bg-bad' : 'bg-(--series-1)')} style={{ width: `${Math.max(0, Math.min(pct, 100))}%` }} /></span>
}

export default function Tarjetas() {
  const q = useApi('/cuentas/tarjetas')
  const ir = useNavigate()
  return (
    <Async query={q} rows={6}>
      {({ tarjetas }) => {
        if (!tarjetas.length) return <Empty title="Todavía no hay tarjetas">Agrega la primera con sus últimos 4 dígitos. Su balance llega con el estado de cuenta.</Empty>
        const suma = (m, k) => tarjetas.reduce((s, t) => s + (t[m][k] || 0), 0)
        const deuda = tarjetas.filter(t => !pagada(t) && t.vence).sort((a, b) => a.vence.localeCompare(b.vence))
        const proxima = deuda[0]
        const conLimite = tarjetas.filter(t => t.dop.disponible !== null)
        return (
          <>
            <Figures className="mb-8 md:max-lg:grid-cols-2">
              <Figure label="Por pagar" value={money(suma('dop', 'restante'))} note={suma('usd', 'restante') ? `más ${money(suma('usd', 'restante'), 'USD', 2)}` : undefined} />
              <Figure label="Próximo pago" value={proxima ? fecha(proxima.vence) : '—'} tone={proxima?.dias < 0 ? 'bad' : undefined} note={proxima ? proxima.nombre : 'Todo pagado'} />
              <Figure label="Desde el corte" value={money(suma('dop', 'consumo_despues'))} note={suma('usd', 'consumo_despues') ? `más ${money(suma('usd', 'consumo_despues'), 'USD', 2)}` : 'Entra en el próximo estado'} />
              <Figure label="Disponible" value={conLimite.length ? money(conLimite.reduce((s, t) => s + t.dop.disponible, 0)) : '—'} note={conLimite.length ? `de ${money(conLimite.reduce((s, t) => s + t.dop.limite, 0))}` : 'Falta el límite'} />
            </Figures>
            <DataTable label="Tarjetas" data={tarjetas} getRowId={t => String(t.cuenta_id)} onRowClick={t => ir(`/cuentas?tab=tarjetas&cuenta=${t.cuenta_id}`)} columns={[
              { id: 'nombre', header: 'Tarjeta', accessorKey: 'nombre', meta: { mobile: 'title', width: 'w-full' }, cell: x => <span><span className="block font-medium">{x.getValue()}</span><span className="hidden text-sm text-ink-3 fila-tabla:block">{x.row.original.terminal || 'Sin tarjeta asignada'}</span></span> },
              { id: 'vence', header: 'Pago', accessorFn: t => t.vence || '', cell: x => <span className="flex flex-col"><Vence t={x.row.original} />{x.row.original.vence && !pagada(x.row.original) && <span className="num hidden text-sm text-ink-3 fila-tabla:block">{fecha(x.row.original.vence)}</span>}</span> },
              { id: 'restante', header: 'Por pagar', accessorFn: t => t.dop.restante, meta: { align: 'right', mobile: 'value', width: 'min-w-30' }, cell: x => <TwoCurrency dop={x.row.original.dop.restante} usd={x.row.original.usd.restante} className="font-semibold" /> },
              { id: 'balance', header: 'Balance al corte', accessorFn: t => t.dop.balance, meta: { align: 'right', mobile: 'hide', width: 'min-w-34' }, cell: x => { const t = x.row.original; return <span className="inline-flex flex-col items-end"><TwoCurrency dop={t.dop.balance} usd={t.usd.balance} /><span className="text-sm text-ink-3">{t.dop.manual || t.usd.manual ? 'puesto a mano' : t.corte ? fecha(t.corte) : ''}</span></span> } },
              { id: 'pagado', header: 'Pagado', accessorFn: t => t.dop.pagado, meta: { align: 'right', mobile: 'hide', width: 'min-w-28' }, cell: x => { const t = x.row.original; return t.dop.pagado || t.usd.pagado ? <TwoCurrency dop={t.dop.pagado} usd={t.usd.pagado} /> : <span className="text-ink-3">—</span> } },
              { id: 'consumo', header: 'Desde el corte', accessorFn: t => t.dop.consumo_despues || t.usd.consumo_despues || null, meta: { align: 'right', mobile: 'hide', width: 'min-w-32' }, cell: x => { const t = x.row.original; return x.getValue() ? <TwoCurrency dop={t.dop.consumo_despues} usd={t.usd.consumo_despues} /> : <span className="text-ink-3">—</span> } },
              { id: 'disponible', header: 'Disponible', accessorFn: t => t.dop.disponible, meta: { align: 'right' }, cell: x => {
                const t = x.row.original
                const pct = usoPct(t.dop)
                if (pct === null) return <span className="text-ink-3">{t.dop.limite ? '—' : 'Sin límite puesto'}</span>
                return <span className="relative inline-flex items-center gap-2 fila-tabla:flex-col fila-tabla:items-end fila-tabla:gap-1"><span className="num"><span className="fila-tabla:hidden">Disponible </span>{money(t.dop.disponible)}{t.usd.disponible !== null && <span className="hidden text-sm text-ink-2 fila-tabla:block">+ {money(t.usd.disponible, 'USD')}</span>}</span><Barra pct={pct} className="w-16 fila-tabla:w-24" /><span className="sr-only">{numero(pct)}% usado</span></span>
              } },
            ]} />
          </>
        )
      }}
    </Async>
  )
}
