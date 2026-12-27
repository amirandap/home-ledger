import { useEffect, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { cn } from '@/lib/cn'
import { numero } from '@/lib/format'

/** Encabezado de pantalla. También pone el título de la pestaña del navegador. */
export function PageHeader({ title, lead, actions, children }) {
  useEffect(() => { document.title = `${title} · Home Ledger` }, [title])
  return (
    <header className="mb-6">
      <div className="flex min-h-10 flex-wrap items-start justify-between gap-x-6 gap-y-3 lg:flex-nowrap">
        <div className="min-w-0">
          <h1 className="text-2xl">{title}</h1>
          {lead && <p className="mt-1.5 max-w-prose text-ink-2">{lead}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 sm:shrink-0">{actions}</div>}
      </div>
      {children}
    </header>
  )
}

/** Bloque de contenido bajo una línea gruesa, como el encabezado de un horario. */
export function Section({ title, note, actions, children, className, id }) {
  return (
    <section aria-label={typeof title === 'string' ? title : undefined} id={id} className={cn('min-w-0', className)}>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t-2 border-ink py-2">
        <h2 className="text-lg">{title}</h2>
        {actions || (note && <span className="text-sm text-ink-3">{note}</span>)}
      </div>
      {actions && note && <p className="-mt-1 mb-2 text-sm text-ink-3">{note}</p>}
      {children}
    </section>
  )
}

/**
 * Pestañas que viven en la URL (?tab=…). `items`: [{ key, label, n }]; `n` es un
 * contador opcional. La primera es la que se ve sin parámetro.
 * Cambiar de pestaña limpia los demás filtros salvo los de `keep`.
 */
export function UrlTabs({ items, param = 'tab', keep = [], label = 'Secciones', className }) {
  const [sp] = useSearchParams()
  const activa = useTab(items, param)
  const marca = useRef(null)
  // En el teléfono la pestaña de un enlace directo puede quedar fuera de la vista.
  useEffect(() => { marca.current?.scrollIntoView({ block: 'nearest', inline: 'center' }) }, [activa])
  return (
    <nav aria-label={label} className={cn('no-scrollbar -mx-4 mb-6 overflow-x-auto border-b border-rule px-4 md:mx-0 md:px-0', className)}>
      <ul className="flex gap-6">
        {items.map((t, i) => {
          const q = new URLSearchParams()
          for (const k of keep) if (sp.get(k)) q.set(k, sp.get(k))
          if (i > 0) q.set(param, t.key)
          const es = t.key === activa
          return (
            <li key={t.key} ref={es ? marca : undefined}>
              <Link to={{ search: q.toString() }} aria-current={es ? 'page' : undefined}
                className={cn('-mb-px flex items-center gap-1.5 border-b-2 py-2.5 font-medium whitespace-nowrap', es ? 'border-accent text-ink' : 'border-transparent text-ink-2 hover:text-ink')}>
                {t.label}
                {t.n > 0 && <span className={cn('num rounded-full px-1.5 text-xs leading-5', es ? 'bg-accent-soft text-accent' : 'bg-sunken text-ink-2')}>{numero(t.n)}</span>}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
export function useTab(items, param = 'tab') {
  const [sp] = useSearchParams()
  const v = sp.get(param)
  return items.some(t => t.key === v) ? v : items[0].key
}

/** Cifra con su nombre y una nota. Para grupos de 2 a 4. */
export function Figure({ label, value, note, tone, className }) {
  return (
    <div className={cn('min-w-0', className)}>
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd className={cn('figure mt-0.5 text-xl', tone === 'bad' && 'text-bad', tone === 'good' && 'text-good')}>{value}</dd>
      {note && <dd className="mt-0.5 text-sm text-ink-3">{note}</dd>}
    </div>
  )
}
export const Figures = ({ children, className }) => <dl className={cn('grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4', className)}>{children}</dl>
