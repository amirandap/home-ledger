import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'

/**
 * Dónde estoy dentro de un detalle. `items`: [{ label, to }]; el último es el
 * nivel actual y no lleva enlace. Cada enlace quita los filtros más profundos.
 */
export default function FilterBreadcrumb({ items }) {
  const migas = items.filter(Boolean)
  return (
    <nav aria-label="Ruta" className="mb-4">
      <ol className="flex flex-wrap items-center gap-1.5 text-base">
        {migas.map((m, i) => (
          <li key={i} className="flex min-w-0 items-center gap-1.5">
            {i > 0 && <ChevronRight className="size-4 shrink-0 text-ink-3" aria-hidden />}
            {m.to && i < migas.length - 1
              ? <Link to={m.to} className="link">{m.label}</Link>
              : <span aria-current="page" className="truncate font-medium">{m.label}</span>}
          </li>
        ))}
      </ol>
    </nav>
  )
}
