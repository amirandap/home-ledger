import { cn } from '@/lib/cn'
import { money, simbolo, numero } from '@/lib/format'

/**
 * Monto de un movimiento. Lo que entra va en verde con "+"; lo que sale, en
 * tinta normal: en una app de gastos el rojo queda para lo que está mal.
 */
export function Amount({ value, currency = 'DOP', decimals = 2, className }) {
  const entra = Number(value) > 0
  return <span className={cn('num', entra && 'font-medium text-good', className)}>{entra && '+'}{money(value, currency, decimals)}</span>
}

/** Saldo en RD$ y US$ sin sumarlos: el segundo va debajo, más chico. */
export function TwoCurrency({ dop, usd, className, align = 'right' }) {
  const principal = dop || !usd ? money(dop || 0) : money(usd, 'USD', 2)
  return (
    <span className={cn('num inline-flex flex-col', align === 'right' ? 'items-end' : 'items-start', className)}>
      <span>{principal}</span>
      {!!dop && !!usd && <span className="text-sm text-ink-2">+ {simbolo('USD')}{numero(usd, 2)}</span>}
    </span>
  )
}
