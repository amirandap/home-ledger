import { createContext, forwardRef, useContext, useId } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/cn'

const Ctx = createContext(null)

/** Etiqueta + control + ayuda o error. El control hereda id y aria del contexto. */
export function Field({ label, hint, error, className, children, optional = false }) {
  const id = useId()
  return (
    <Ctx.Provider value={{ id, describe: hint || error ? `${id}-nota` : undefined, invalido: !!error }}>
      <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
        <label htmlFor={id} className="text-sm font-medium text-ink-2">
          {label}{optional && <span className="font-normal text-ink-3"> (opcional)</span>}
        </label>
        {children}
        {(error || hint) && <p id={`${id}-nota`} className={cn('text-sm', error ? 'text-bad' : 'text-ink-3')}>{error || hint}</p>}
      </div>
    </Ctx.Provider>
  )
}

export function useControl(props) {
  const c = useContext(Ctx)
  return { id: props.id || c?.id, 'aria-describedby': c?.describe, 'aria-invalid': c?.invalido || undefined }
}

export const claseControl = 'w-full rounded-md border border-edge/70 bg-page px-3 text-base text-ink transition-colors hover:border-edge aria-invalid:border-bad disabled:opacity-60'

export const Input = forwardRef(function Input({ className, size = 'md', type = 'text', ...p }, ref) {
  return <input ref={ref} type={type} {...useControl(p)} {...p} className={cn(claseControl, size === 'sm' ? 'h-8 text-sm' : 'h-10', type === 'number' && 'num', className)} />
})

export const Textarea = forwardRef(function Textarea({ className, rows = 3, ...p }, ref) {
  return <textarea ref={ref} rows={rows} {...useControl(p)} {...p} className={cn(claseControl, 'py-2', className)} />
})

/** `options`: [{ value, label }] o ['a','b']. O bien <option> como children. */
export const Select = forwardRef(function Select({ className, size = 'md', options, children, ...p }, ref) {
  return (
    <span className={cn('relative inline-block', !/(^|\s)w-/.test(className || '') && 'w-full', className)}>
      <select ref={ref} {...useControl(p)} {...p} className={cn(claseControl, 'appearance-none pr-8 text-ellipsis', size === 'sm' ? 'h-8 text-sm' : 'h-10')}>
        {options ? options.map(o => (typeof o === 'object' ? <option key={o.value} value={o.value}>{o.label}</option> : <option key={o} value={o}>{o}</option>)) : children}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-ink-3" />
    </span>
  )
})

export function Checkbox({ label, className, hint, ...p }) {
  return (
    <label className={cn('inline-flex cursor-pointer items-start gap-2.5 text-base', className)}>
      <input type="checkbox" {...p} className="mt-[3px] size-4 shrink-0 accent-(--accent)" />
      {label && <span>{label}{hint && <span className="block text-sm text-ink-3">{hint}</span>}</span>}
    </label>
  )
}

/** Opciones excluyentes en una fila, para 2 a 4 valores cortos. */
export function Segmented({ value, onChange, options, label, size = 'md' }) {
  const nombre = useId()
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex shrink-0 rounded-md border border-edge/60 p-0.5">
      {options.map(o => (
        <label key={o.value} className={cn(
          'cursor-pointer rounded-[4px] font-medium whitespace-nowrap has-focus-visible:outline-2 has-focus-visible:outline-accent',
          size === 'sm' ? 'px-2.5 py-1 text-sm' : 'px-3 py-1.5 text-base',
          o.value === value ? 'bg-ink text-page' : 'text-ink-2 hover:text-ink',
        )}>
          <input type="radio" name={nombre} className="sr-only" checked={o.value === value} onChange={() => onChange(o.value)} />
          {o.label}
        </label>
      ))}
    </div>
  )
}
