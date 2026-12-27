import { Link } from 'react-router-dom'
import { cn } from '@/lib/cn'
import { money } from '@/lib/format'

/**
 * Lista ordenada con barra: "en qué se va". Cada fila puede ser un enlace.
 *   items  [{ key, label, value, extra?, target?, note?, to?, tone? }]
 *          extra   parte adicional de la barra, rayada (por confirmar)
 *          target  marca vertical de referencia (lo habitual, el presupuesto)
 */
export default function BarList({ items, format = v => money(v), max, targetLabel, className }) {
  const tope = max || Math.max(1, ...items.map(i => Math.max(i.value + (i.extra || 0), i.target || 0)))
  const color = i => (i.tone === 'bad' ? 'bg-bad' : 'bg-(--series-1)')
  const ancho = v => `${Math.max(0, Math.min(100, (v / tope) * 100))}%`
  return (
    <ul className={cn('flex flex-col', className)}>
      {items.map(i => {
        const fila = (
          <>
            <span className="flex items-baseline justify-between gap-4">
              <span className="min-w-0 truncate">{i.label}</span>
              <span className="num font-medium">{format(i.value + (i.extra || 0))}</span>
            </span>
            <span className="relative mt-1.5 block h-2 rounded-sm bg-sunken" aria-hidden>
              <span className="absolute inset-y-0 left-0 flex overflow-hidden rounded-sm" style={{ width: ancho(i.value + (i.extra || 0)) }}>
                <span className={cn('h-full', color(i))} style={{ width: `${(i.value / (i.value + (i.extra || 0) || 1)) * 100}%` }} />
                <span className={cn('h-full flex-1 opacity-45', color(i))} />
              </span>
              {i.target > 0 && <span className="absolute -inset-y-1 w-0.5 bg-ink" style={{ left: `calc(${ancho(i.target)} - 1px)` }} />}
            </span>
            {i.note && <span className="mt-1.5 block text-sm text-ink-3">{i.note}</span>}
            {i.target > 0 && targetLabel && <span className="sr-only">{targetLabel}: {format(i.target)}</span>}
          </>
        )
        return (
          <li key={i.key} className="border-b border-rule last:border-0">
            {i.to ? <Link to={i.to} className="-mx-2 block rounded-sm px-2 py-2.5 hover:bg-sunken">{fila}</Link> : <div className="py-2.5">{fila}</div>}
          </li>
        )
      })}
    </ul>
  )
}
