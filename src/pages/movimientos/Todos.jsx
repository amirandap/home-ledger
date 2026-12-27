import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import TransactionsTable from '@/components/TransactionsTable'
import Button from '@/components/ui/Button'
import { Empty } from '@/components/ui/Feedback'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import { descargar, query } from '@/lib/api'
import { useAction, useApi } from '@/lib/queries'
import BarraLote from './BarraLote'
import { BarraFiltros, useFiltros } from './filtros'

export default function Todos() {
  const filtros = useFiltros()
  return (
    <>
      <BarraFiltros filtros={filtros} />
      <Lista params={filtros.params}
        empty={<Empty title="Ningún movimiento coincide" action={filtros.activos.length > 0 && <Button onClick={filtros.limpiar}>Quitar los filtros</Button>}>{filtros.activos.length ? 'Prueba con menos filtros o con otro período.' : 'No hay movimientos en este período.'}</Empty>} />
    </>
  )
}

export function Exportar() {
  const { params } = useFiltros()
  const bajar = useAction(() => descargar('/movimientos/csv', params))
  return <Button icon={Download} loading={bajar.isPending} onClick={() => bajar.mutate()}>Exportar CSV</Button>
}

export function SinTipo() {
  return <Lista params={{ tipo: 'ninguno', avisos: 1 }} empty={<Empty title="Todo tiene tipo">Cada movimiento cuenta como gasto, ingreso, nómina o transferencia.</Empty>} />
}

function Lista({ params, empty }) {
  const { get } = useUrlFilters()
  const [ids, setIds] = useState(new Set())
  const clave = query(params)
  useEffect(() => setIds(new Set()), [clave])
  // Los mismos parámetros que pide TransactionsTable: sale de la caché, no del servidor.
  const total = useApi('/movimientos', { ...params, orden: get('orden', 'fecha'), dir: get('dir', 'desc'), limit: 50, offset: Number(get('desde_fila', 0)) || 0 }).data?.total || 0
  return (
    <>
      <TransactionsTable filters={params} selectable selected={ids} onSelect={setIds} empty={empty} />
      {ids.size > 0 && <BarraLote ids={ids} setIds={setIds} total={total} params={params} />}
    </>
  )
}
