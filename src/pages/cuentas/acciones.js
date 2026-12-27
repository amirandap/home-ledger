import { useNavigate } from 'react-router-dom'
import { Archive, ArchiveRestore, Trash2 } from 'lucide-react'
import { api } from '@/lib/api'
import { useAction } from '@/lib/queries'
import { useFeedback } from '@/components/ui/Feedback'

/** Archivar, reactivar y borrar una cuenta, listos para un <Menu>. `volver`: a dónde ir si se borra desde su detalle. */
export function useAccionesDeCuenta(volver) {
  const { toast, confirm } = useFeedback()
  const ir = useNavigate()
  const activar = useAction(({ c, activa }) => api(`/cuentas/${c.id}`, { method: 'PUT', body: { activa } }), {
    onSuccess: (_d, { c, activa }) => toast(activa ? `${c.nombre} está activa otra vez` : `${c.nombre} quedó archivada`, activa ? undefined : { action: { label: 'Deshacer', run: () => activar.mutate({ c, activa: true }) } }),
  })
  const borrar = useAction(c => api(`/cuentas/${c.id}`, { method: 'DELETE' }), { ok: (_d, c) => `${c.nombre} se borró`, onSuccess: () => volver && ir(volver) })

  const pedirBorrar = async c => {
    const body = c.hijas ? `Las ${c.hijas} cuentas que agrupa quedan ${c.parent_id ? 'en su grupo de arriba' : 'sueltas'}. No se borra nada de ellas.` : 'Solo se puede si no tiene movimientos ni estados. Para dejar de verla sin perder su historia, archívala.'
    if (await confirm({ title: `Borrar ${c.nombre}`, body, action: 'Borrar', danger: true })) borrar.mutate(c)
  }
  return c => [
    c.activa ? { label: 'Archivar', icon: Archive, onSelect: () => activar.mutate({ c, activa: false }) } : { label: 'Reactivar', icon: ArchiveRestore, onSelect: () => activar.mutate({ c, activa: true }) },
    null,
    { label: 'Borrar', icon: Trash2, danger: true, onSelect: () => pedirBorrar(c) },
  ]
}
