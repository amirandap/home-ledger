import { ArrowRight } from 'lucide-react'
import { query } from '@/lib/api'
import Button from './ui/Button'
import FilterBreadcrumb from './FilterBreadcrumb'
import TransactionsTable from './TransactionsTable'

/**
 * El detalle detrás de una cifra, en la misma pantalla y con su filtro en la URL
 * (nunca un modal). `crumbs` son los niveles; `filters`, los de /api/movimientos.
 */
export default function DrilldownPanel({ crumbs, filters, children }) {
  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <FilterBreadcrumb items={crumbs} />
        <Button size="sm" to={`/movimientos${query(filters)}`}>Abrir en Movimientos<ArrowRight className="size-4" aria-hidden /></Button>
      </div>
      {children}
      <TransactionsTable filters={filters} />
    </div>
  )
}
