import { lazy, Suspense } from 'react'
import { useNavigate } from 'react-router-dom'
import { Select } from '@/components/ui/Field'
import { Skeleton } from '@/components/ui/Feedback'
import { PageHeader, UrlTabs, useTab } from '@/components/ui/Page'
import { useApi } from '@/lib/queries'

const SECCIONES = [
  { key: 'correos', label: 'Correos', Vista: lazy(() => import('./sistema/Correos')) },
  { key: 'conciliacion', label: 'Conciliación', Vista: lazy(() => import('./sistema/Conciliacion')) },
  { key: 'reglas', label: 'Reglas', Vista: lazy(() => import('./sistema/Reglas')) },
  { key: 'categorias', label: 'Categorías', Vista: lazy(() => import('./sistema/Categorias')) },
  { key: 'tasas', label: 'Tasas', Vista: lazy(() => import('./sistema/Tasas')) },
  { key: 'amazon', label: 'Amazon', Vista: lazy(() => import('./sistema/Amazon')) },
  { key: 'configuracion', label: 'Configuración', Vista: lazy(() => import('./sistema/Configuracion')) },
]

export default function Sistema() {
  const tab = useTab(SECCIONES)
  const ir = useNavigate()
  const avisos = useApi('/avisos/resumen')
  const n = { conciliacion: avisos.data?.por_decidir }
  const { Vista } = SECCIONES.find(s => s.key === tab)

  return (
    <>
      <PageHeader title="Sistema" />
      {/* Siete pestañas no caben en el teléfono: ahí son una lista */}
      <Select aria-label="Sección" className="mb-6 md:hidden" value={tab} onChange={e => ir({ search: `?tab=${e.target.value}` })}
        options={SECCIONES.map(s => ({ value: s.key, label: n[s.key] ? `${s.label} (${n[s.key]})` : s.label }))} />
      <UrlTabs items={SECCIONES.map(s => ({ ...s, n: n[s.key] }))} className="hidden md:block" />
      <Suspense key={tab} fallback={<Skeleton rows={6} />}><Vista /></Suspense>
    </>
  )
}
