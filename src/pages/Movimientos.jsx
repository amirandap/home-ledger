import { lazy, Suspense, useEffect } from 'react'
import { Skeleton } from '@/components/ui/Feedback'
import { PageHeader, UrlTabs, useTab } from '@/components/ui/Page'
import { useApi } from '@/lib/queries'
import Todos, { Exportar, SinTipo } from './movimientos/Todos'

const SinCategoria = lazy(() => import('./movimientos/SinCategoria'))
const Revisar = lazy(() => import('./movimientos/Revisar'))
const Transferencias = lazy(() => import('./movimientos/Transferencias'))

const VISTAS = [
  { key: 'todos', label: 'Todos', Vista: Todos },
  { key: 'sin-categoria', label: 'Sin categoría', Vista: SinCategoria },
  { key: 'sin-tipo', label: 'Sin tipo', Vista: SinTipo },
  { key: 'revisar', label: 'Por revisar', Vista: Revisar },
  { key: 'transferencias', label: 'Transferencias', Vista: Transferencias },
]

export default function Movimientos() {
  const vista = useTab(VISTAS, 'vista')
  const pendientes = useApi('/movimientos/pendientes')
  const revision = useApi('/revision')
  const n = { 'sin-categoria': pendientes.data?.sin_categoria, 'sin-tipo': pendientes.data?.sin_tipo, revisar: revision.data?.hallazgos.length }
  // En el teléfono no caben las cinco pestañas: que la activa quede a la vista. Los números las ensanchan al llegar.
  useEffect(() => { document.querySelector('nav[aria-label=Vistas] [aria-current]')?.scrollIntoView({ inline: 'center', block: 'nearest' }) }, [vista, pendientes.data, revision.data])
  const { Vista } = VISTAS.find(v => v.key === vista)
  return (
    <>
      <PageHeader title="Movimientos" actions={vista === 'todos' && <Exportar />} />
      <UrlTabs items={VISTAS.map(v => ({ ...v, n: n[v.key] }))} param="vista" label="Vistas" />
      <Suspense key={vista} fallback={<Skeleton rows={6} />}><Vista /></Suspense>
    </>
  )
}
