import { useMemo } from 'react'
import { Pause, Pencil, Play, Trash2 } from 'lucide-react'
import { api } from '@/lib/api'
import { bimoneda, enDias, fecha, plural } from '@/lib/format'
import { useAction, useApi, useCategories } from '@/lib/queries'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import { TwoCurrency } from '@/components/ui/Amount'
import Button from '@/components/ui/Button'
import DataTable from '@/components/DataTable'
import { Async, Empty, useFeedback } from '@/components/ui/Feedback'
import { Menu } from '@/components/ui/Menu'
import { Section } from '@/components/ui/Page'
import { exacto, frecuencia } from './comun'

/** Editar, pausar y eliminar: iguales en la lista y en el historial. */
export function useAccionesPlantilla({ onEditar, onEliminada }) {
  const { confirm, toast } = useFeedback()
  const activar = useAction(({ p, activa }) => api(`/facturas/plantillas/${p.id}`, { method: 'PUT', body: { activa } }), {
    onSuccess: (_, { p, activa }) => toast(activa ? `${p.nombre} está activa de nuevo` : `${p.nombre} quedó en pausa`, { action: { label: 'Deshacer', run: () => activar.mutate({ p, activa: !activa }) } }),
  })
  const eliminar = useAction(({ p, historial }) => api(`/facturas/plantillas/${p.id}`, { method: 'DELETE', params: { historial: historial ? 1 : null } }), { ok: (_, { p }) => `${p.nombre} se eliminó`, onSuccess: () => onEliminada?.() })
  const pedirEliminar = async (p, conHistorial) => {
    const body = conHistorial
      ? `Se borran sus ${plural(p.periodos, 'período', 'períodos')} y la constancia de qué movimiento pagó cada uno. Los movimientos y los comprobantes no se borran. Si solo dejaste de pagarla, mejor ponla en pausa.`
      : 'No tiene pagos registrados.'
    if (await confirm({ title: `Eliminar "${p.nombre}"`, body, action: conHistorial ? 'Eliminar con su historial' : 'Eliminar', danger: true })) eliminar.mutate({ p, historial: conHistorial })
  }
  return p => [
    { label: 'Editar', icon: Pencil, onSelect: () => onEditar(p) },
    p.activa ? { label: 'Poner en pausa', icon: Pause, onSelect: () => activar.mutate({ p, activa: false }) } : { label: 'Reactivar', icon: Play, onSelect: () => activar.mutate({ p, activa: true }) },
    null,
    { label: 'Eliminar', icon: Trash2, danger: true, onSelect: () => pedirEliminar(p, p.periodos > 0) },
  ]
}

const GRUPOS = [
  ['Gastos', p => p.activa && p.clase === 'fija' && p.sentido === 'sale'], ['Tarjetas', p => p.activa && p.clase === 'tarjeta'],
  ['Ingresos', p => p.activa && p.sentido === 'entra'], ['En pausa', p => !p.activa],
]

export default function Recurrentes({ onNueva, onEditar }) {
  const q = useApi('/facturas/plantillas')
  const { patch } = useUrlFilters()
  const { nombre: categoria } = useCategories()
  const acciones = useAccionesPlantilla({ onEditar })
  const columnas = useMemo(() => [
    { id: 'nombre', header: 'Nombre', accessorFn: p => p.nombre, meta: { mobile: 'title', width: 'w-[26%]', wrap: true }, cell: ({ row: { original: p } }) => (
      <span><span className="font-medium">{p.nombre}</span>{p.proveedor && p.proveedor !== p.nombre && <span className="hidden text-sm text-ink-3 fila-tabla:block">{p.proveedor}</span>}</span>
    ) },
    { id: 'repite', header: 'Se repite', accessorFn: frecuencia, meta: { width: 'w-[22%]', wrap: true }, cell: ({ row: { original: p } }) => <span>{frecuencia(p)}{p.automatica && <span className="text-sm text-ink-3 fila-tabla:block"><span className="fila-tabla:hidden">, </span>débito automático</span>}</span> },
    { id: 'categoria', header: 'Categoría', accessorFn: p => categoria(p.categoria_id)?.split(' / ').pop() || null, meta: { mobile: 'hide', width: 'w-[16%]' } },
    { id: 'proximo', header: 'Próximo', accessorFn: p => p.proximo?.vence || null, meta: { width: 'w-[17%]' }, cell: ({ row: { original: p } }) => (p.vencidas
      ? <span className="text-bad">{plural(p.vencidas, p.sentido === 'entra' ? 'atrasado' : 'vencida', p.sentido === 'entra' ? 'atrasados' : 'vencidas')}{p.proximo && <span className="text-sm text-ink-3"> luego, {fecha(p.proximo.vence)}</span>}</span>
      : p.proximo ? <span>{fecha(p.proximo.vence)} <span className="text-sm text-ink-3">{enDias(p.proximo.dias)}</span></span> : null) },
    { id: 'monto', header: 'Monto', accessorFn: p => p.monto, meta: { align: 'right', mobile: 'value' }, cell: ({ row: { original: p } }) => <MontoPlantilla p={p} /> },
    { id: 'acciones', header: '', enableSorting: false, meta: { align: 'right', mobile: 'value', width: 'w-12' }, cell: ({ row: { original: p } }) => <Menu label={`Acciones de ${p.nombre}`} items={acciones(p)} /> },
  // eslint-disable-next-line react-hooks/exhaustive-deps -- las acciones se leen al abrir el menú
  ], [categoria])

  return (
    <Async query={q} rows={10}>
      {({ plantillas }) => (!plantillas.length ? <Empty title="Todavía no hay nada recurrente" action={<Button variant="primary" onClick={onNueva}>Agregar la primera</Button>}>Alquiler, luz, colegio, salario: lo que se repite se registra una vez y aparece en la agenda en su fecha.</Empty> : (
        <div className="flex flex-col gap-10">
          {GRUPOS.map(([titulo, es]) => {
            const lista = plantillas.filter(es)
            if (!lista.length) return null
            const fijas = lista.filter(p => p.clase === 'fija' && p.activa)
            const suma = m => fijas.filter(p => p.moneda === m).reduce((s, p) => s + p.al_mes, 0)
            return (
              <Section key={titulo} title={titulo} note={fijas.length ? `Unos ${bimoneda({ dop: suma('DOP'), usd: suma('USD') })} al mes` : null}>
                <DataTable data={lista} columns={columnas} label={titulo} pageSize={100} onRowClick={p => patch({ plantilla: p.id })} />
              </Section>
            )
          })}
        </div>
      ))}
    </Async>
  )
}

function MontoPlantilla({ p }) {
  if (p.clase === 'tarjeta') return p.proximo ? <TwoCurrency dop={p.proximo.dop} usd={p.proximo.usd} /> : <span className="text-ink-3">Según estado</span>
  return <span className="num inline-flex flex-col items-end">{p.monto ? exacto(p.monto, p.moneda) : <span className="text-ink-3">Sin monto</span>}{p.variable && <span className="text-sm text-ink-3">varía</span>}</span>
}
