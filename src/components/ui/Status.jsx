import { CircleAlert, CircleCheck, CircleDashed, Clock, Info, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/cn'

const TONOS = {
  good: ['text-good', CircleCheck], warn: ['text-warn', TriangleAlert], bad: ['text-bad', CircleAlert],
  info: ['text-accent', Info], wait: ['text-ink-2', Clock], idle: ['text-ink-3', CircleDashed],
}

/** Estado: icono + palabra. El color nunca va solo. */
export default function Status({ tone = 'idle', children, icon, className }) {
  const [clase, IconoDef] = TONOS[tone]
  const Icono = icon || IconoDef
  return (
    <span className={cn('inline-flex items-center gap-1.5 align-middle text-sm font-medium whitespace-nowrap', clase, className)}>
      <Icono className="size-4 shrink-0" aria-hidden />{children}
    </span>
  )
}

/** Etiqueta neutra para datos cortos (moneda, tipo, cantidad). */
export function Tag({ children, className }) {
  return <span className={cn('inline-flex items-center rounded-sm bg-sunken px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-ink-2', className)}>{children}</span>
}
