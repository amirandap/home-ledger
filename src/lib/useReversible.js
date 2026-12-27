import { useAction } from '@/lib/queries'
import { useFeedback } from '@/components/ui/Feedback'

/**
 * Acción que avisa y se puede deshacer desde el mismo aviso.
 *
 *   const { hacer, haciendo } = useReversible()
 *   hacer({ run: () => api(…), texto: 'Aviso descartado', deshacer: () => api(…) })
 *
 * `texto` y `deshacer` pueden usar la respuesta: texto: r => …, deshacer: r => api(…)
 */
export function useReversible() {
  const { toast } = useFeedback()
  const accion = useAction(({ run }) => run(), {
    onSuccess: (r, { texto, deshacer, luego }) => {
      toast(typeof texto === 'function' ? texto(r) : texto, deshacer && { action: { label: 'Deshacer', run: () => accion.mutate({ run: () => deshacer(r), texto: 'Listo, quedó como estaba' }) } })
      luego?.(r)
    },
  })
  return { hacer: accion.mutate, haciendo: accion.isPending }
}
