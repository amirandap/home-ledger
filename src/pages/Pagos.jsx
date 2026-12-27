import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FileUp, Plus } from 'lucide-react'
import { useApi } from '@/lib/queries'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import Button from '@/components/ui/Button'
import { PageHeader, UrlTabs, useTab } from '@/components/ui/Page'
import Agenda from './pagos/Agenda'
import Conciliar from './pagos/Conciliar'
import { useSubida } from '@/lib/useSubida'
import Factura from './pagos/Factura'
import Formulario from './pagos/Formulario'
import Historial from './pagos/Historial'
import Recurrentes from './pagos/Recurrentes'

export default function Pagos() {
  const { get } = useUrlFilters()
  const ir = useNavigate()
  const [editando, setEditando] = useState(null) // plantilla, o {} para una nueva
  const sugerencias = useApi('/facturas/sugerencias')
  const tabs = [{ key: 'agenda', label: 'Agenda' }, { key: 'recurrentes', label: 'Recurrentes' }, { key: 'conciliar', label: 'Conciliar', n: sugerencias.data?.sugerencias.length }]
  const tab = useTab(tabs)
  const { elegir, subiendo, campo } = useSubida({ ok: d => (d.periodo_id ? 'Factura guardada en su período' : 'Guardada. Falta decir de cuál factura es'), onSuccess: d => ir(d.periodo_id ? `/pagos?factura=${d.periodo_id}` : '/pagos?tab=conciliar') })

  const nueva = () => setEditando({})
  const formulario = editando && <Formulario key={editando.id || 'nueva'} plantilla={editando.id ? editando : null} onClose={() => setEditando(null)} onCreada={p => ir(`/pagos?tab=recurrentes&plantilla=${p.id}`)} />
  if (get('factura')) return <Factura id={get('factura')} />
  if (tab === 'recurrentes' && get('plantilla')) return <><Historial id={get('plantilla')} onEditar={setEditando} />{formulario}</>

  return (
    <>
      <PageHeader title="Pagos" actions={<>
        <Button icon={FileUp} loading={subiendo} onClick={() => elegir({ tipo: 'factura' })}>Subir factura</Button>
        <Button variant="primary" icon={Plus} onClick={nueva}>Nuevo recurrente</Button>
      </>} />
      {campo}
      <UrlTabs items={tabs} />
      {tab === 'agenda' && <Agenda onNueva={nueva} />}
      {tab === 'recurrentes' && <Recurrentes onNueva={nueva} onEditar={setEditando} />}
      {tab === 'conciliar' && <Conciliar />}
      {formulario}
    </>
  )
}
