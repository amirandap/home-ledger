import { useState } from 'react'
import { ChartNoAxesColumn, Table2 } from 'lucide-react'
import Button from '../ui/Button'
import { cn } from '@/lib/cn'

/**
 * Marco de un gráfico: leyenda, y un botón para ver los mismos datos en tabla.
 *   legend  [{ label, color, dash?, value? }]   solo con 2 series o más
 *   table   { head: ['Mes','Ingreso'], rows: [['ene','RD$1']] }
 */
export default function ChartFrame({ legend, table, label, children, className }) {
  const [enTabla, setEnTabla] = useState(false)
  return (
    <figure aria-label={label} className={cn('min-w-0', className)}>
      <div className="mb-2 flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-2">
          {(legend || []).map(l => (
            <li key={l.label} className="flex items-center gap-2">
              <svg width="16" height="10" aria-hidden>{l.dash || l.line
                ? <line x1="0" x2="16" y1="5" y2="5" stroke={l.color} strokeWidth="2.5" strokeDasharray={l.dash} />
                : <rect width="10" height="10" x="3" rx="2" fill={l.color} />}</svg>
              {l.label}{l.value && <span className="num font-medium text-ink">{l.value}</span>}
            </li>
          ))}
        </ul>
        {table && <Button size="sm" variant="ghost" className="-mr-2.5 ml-auto" icon={enTabla ? ChartNoAxesColumn : Table2} onClick={() => setEnTabla(v => !v)}>{enTabla ? 'Ver gráfico' : 'Ver tabla'}</Button>}
      </div>
      {enTabla ? <SimpleTable {...table} /> : children}
    </figure>
  )
}

export function SimpleTable({ head, rows }) {
  return (
    <div className="max-h-80 overflow-auto">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-page"><tr className="border-b border-rule">{head.map((h, i) => <th key={i} scope="col" className={cn('py-2 pr-4', i > 0 && 'text-right')}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-b border-rule">{r.map((c, j) => (j ? <td key={j} className="num py-1.5 pr-4 text-right">{c}</td> : <th key={j} scope="row" className="py-1.5 pr-4 font-normal">{c}</th>))}</tr>)}</tbody>
      </table>
    </div>
  )
}

/** Globo de detalle. Se corre a la izquierda si no cabe. */
export function Bubble({ x, width, top = 0, children }) {
  const aLaIzquierda = x > width * 0.6
  return (
    <div className="pointer-events-none absolute z-10 w-max max-w-64 rounded-md border border-rule bg-surface px-3 py-2 text-sm shadow-float" style={{ top, left: x, transform: `translateX(${aLaIzquierda ? 'calc(-100% - 12px)' : '12px'})` }}>
      {children}
    </div>
  )
}
export function BubbleRow({ color, label, value, strong }) {
  return (
    <div className={cn('flex items-baseline justify-between gap-5', strong && 'font-semibold')}>
      <span className="flex items-baseline gap-2 text-ink-2">{color && <span className="size-2 rounded-full" style={{ background: color }} />}{label}</span>
      <span className="num text-ink">{value}</span>
    </div>
  )
}
