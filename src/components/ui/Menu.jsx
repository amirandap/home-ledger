import * as M from '@radix-ui/react-dropdown-menu'
import * as T from '@radix-ui/react-tooltip'
import { Ellipsis } from 'lucide-react'
import { cn } from '@/lib/cn'
import Button from './Button'

/** Acciones secundarias de una fila. `items`: [{ label, icon, onSelect, danger, disabled } | null]; null separa. */
export function Menu({ items, label = 'Más acciones', trigger, align = 'end' }) {
  return (
    <M.Root modal={false}>
      <M.Trigger asChild>{trigger || <Button variant="ghost" size="sm" icon={Ellipsis} aria-label={label} />}</M.Trigger>
      <M.Portal>
        <M.Content align={align} sideOffset={4} className="anim-fade z-50 min-w-48 rounded-md border border-rule bg-surface p-1 shadow-float" onClick={e => e.stopPropagation()}>
          {items.filter(i => i !== undefined && i !== false).map((i, k) => (i === null ? <M.Separator key={k} className="my-1 h-px bg-rule" /> : (
            <M.Item key={k} disabled={i.disabled} onSelect={i.onSelect}
              className={cn('flex cursor-pointer items-center gap-2.5 rounded-sm px-2.5 py-2 text-base outline-none data-disabled:opacity-50 data-highlighted:bg-sunken', i.danger && 'text-bad')}>
              {i.icon && <i.icon className="size-4 shrink-0" aria-hidden />}{i.label}
            </M.Item>
          )))}
        </M.Content>
      </M.Portal>
    </M.Root>
  )
}

/** Explicación corta al pasar el mouse o enfocar. No poner acá nada imprescindible. */
export function Hint({ text, children }) {
  if (!text) return children
  return (
    <T.Root delayDuration={250}>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal><T.Content sideOffset={6} className="anim-fade z-60 max-w-xs rounded-md bg-ink px-3 py-2 text-sm text-page shadow-float">{text}</T.Content></T.Portal>
    </T.Root>
  )
}
export const HintProvider = T.Provider
