import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './api'
import { useFeedback } from '@/components/ui/Feedback'

/**
 * Lectura: useApi('/pagos', { mes }) → consulta de react-query. La clave es la
 * ruta más sus parámetros, así dos pantallas que piden lo mismo comparten caché.
 */
export function useApi(ruta, params, opciones) {
  return useQuery({ queryKey: params ? [ruta, params] : [ruta], queryFn: ({ signal }) => api(ruta, { params, signal }), ...opciones })
}

/** Para el formulario de edición: sin esto, al reabrirlo parte de la copia de antes de guardar y devuelve los valores viejos. */
export const FRESCO = { gcTime: 0 }

/**
 * Escritura con avisos incluidos. Al terminar refresca lo que está en pantalla:
 * casi todo depende de los mismos movimientos, así que se refresca todo.
 *
 *   const guardar = useAction(v => api(`/facturas/${id}`, { method: 'PUT', body: v }), { ok: 'Guardado' })
 *   guardar.mutate(valores, { onSuccess: cerrar })
 *
 * `ok` puede ser texto, (datos, variables) => texto, o null para no avisar.
 */
export function useAction(fn, { ok, onSuccess } = {}) {
  const qc = useQueryClient()
  const { toast } = useFeedback()
  return useMutation({
    mutationFn: fn,
    onSuccess: (datos, vars) => {
      const texto = typeof ok === 'function' ? ok(datos, vars) : ok
      if (texto) toast(texto)
      onSuccess?.(datos, vars)
    },
    onError: e => toast(e.message, 'error'),
    // También si falla: una acción de varios pasos pudo quedarse a medias.
    onSettled: () => qc.invalidateQueries(),
  })
}

/** Categorías con su árbol resuelto y las opciones listas para <Combobox>. */
export function useCategories() {
  const q = useApi('/categorias', undefined, { staleTime: 60_000 })
  const datos = useMemo(() => {
    const lista = q.data || []
    const porId = new Map(lista.map(c => [c.id, c]))
    const raiz = lista.filter(c => !c.parent_id || !porId.has(c.parent_id))
    const opciones = []
    const agregar = (c, ruta) => {
      opciones.push({ value: c.id, label: c.nombre, group: ruta || undefined })
      for (const h of lista) if (h.parent_id === c.id) agregar(h, ruta ? `${ruta} / ${c.nombre}` : c.nombre)
    }
    for (const c of raiz) agregar(c, '')
    const nombre = id => { const o = opciones.find(x => x.value === Number(id)); return o ? (o.group ? `${o.group} / ${o.label}` : o.label) : null }
    return { lista, porId, raiz, opciones, nombre }
  }, [q.data])
  return { ...datos, query: q }
}

/** Cuentas para filtros y selectores. Forma: la de GET /api/cuentas. */
export function useAccounts() {
  const q = useApi('/cuentas', undefined, { staleTime: 60_000 })
  const cuentas = q.data?.cuentas || []
  return { cuentas, opciones: cuentas.map(c => ({ value: c.id, label: c.nombre, detail: c.tipo === 'tarjeta' ? 'Tarjeta' : undefined })), query: q }
}
