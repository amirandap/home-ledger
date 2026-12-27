import { useLayoutEffect, useRef } from 'react'
import { X } from 'lucide-react'
import CategoryPicker from '@/components/CategoryPicker'
import Button from '@/components/ui/Button'
import { useFeedback } from '@/components/ui/Feedback'
import { Select } from '@/components/ui/Field'
import { api } from '@/lib/api'
import { numero, plural, TIPOS } from '@/lib/format'
import { useCategories } from '@/lib/queries'
import { useReversible } from '@/lib/useReversible'

const CONFIRMAR_DESDE = 100

// La barra va pegada al borde de abajo: las listas de sus campos abren hacia arriba.
export const HACIA_ARRIBA = '[&_ul]:bottom-full [&_ul]:mt-0 [&_ul]:mb-1'

/** Barra fija que aparece al elegir filas. En el teléfono queda sobre el menú. */
export function Barra({ n, nombre = ['elegido', 'elegidos'], onClear, extra, children }) {
  const ref = useRef()
  // Los avisos flotantes leen --barra para salir por encima y no tapar los botones.
  useLayoutEffect(() => {
    const raiz = document.documentElement.style
    raiz.setProperty('--barra', `${ref.current.offsetHeight}px`)
    return () => raiz.removeProperty('--barra')
  }, [])
  return (
    <>
      <div className="h-32 md:h-16" aria-hidden />
      <div ref={ref} role="region" aria-label="Acciones para lo elegido" className="anim-rise fixed inset-x-0 bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-40 border-t-2 border-ink bg-surface shadow-float md:bottom-0 md:left-52">
        <div className="flex max-w-[1240px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 md:px-10">
          <span className="font-medium whitespace-nowrap" aria-live="polite">{plural(n, ...nombre)}</span>
          {extra}
          <Button variant="ghost" size="sm" icon={X} className="ml-auto md:order-last" aria-label="Soltar lo elegido" onClick={onClear} />
          <div className="flex w-full items-center gap-2 md:ml-4 md:w-auto">{children}</div>
        </div>
      </div>
    </>
  )
}

/** Cambia categoría o tipo de los movimientos elegidos. Se aplica al elegir y se puede deshacer. */
export default function BarraLote({ ids, setIds, total, params }) {
  const { confirm, toast } = useFeedback()
  const { nombre } = useCategories()
  const { hacer, haciendo } = useReversible()

  const aplicar = async (cambio, destino) => {
    if (ids.size >= CONFIRMAR_DESDE && !(await confirm({ title: `¿Cambiar ${numero(ids.size)} movimientos?`, body: `Todos quedarán en ${destino}.`, action: 'Cambiar' }))) return
    hacer({
      run: () => api('/movimientos', { method: 'PUT', body: { ids: [...ids], ...cambio } }),
      texto: r => `${plural(r.cambiados, 'movimiento pasó', 'movimientos pasaron')} a ${destino}`,
      deshacer: async r => { for (const grupo of r.antes) await api('/movimientos', { method: 'PUT', body: grupo }) },
      luego: () => setIds(new Set()),
    })
  }
  const elegirTodos = async () => {
    try { setIds(new Set((await api('/movimientos/ids', { params })).ids)) } catch (e) { toast(e.message, 'error') }
  }

  return (
    <Barra n={ids.size} onClear={() => setIds(new Set())} extra={ids.size < total && <button type="button" className="link text-sm" onClick={elegirTodos}>Elegir los {numero(total)}</button>}>
      <CategoryPicker aria-label="Categoría para lo elegido" placeholder="Poner categoría" className={`min-w-0 flex-1 md:w-72 ${HACIA_ARRIBA}`} value={null} onChange={id => id && aplicar({ categoria_id: id }, nombre(id) || 'la categoría nueva')} disabled={haciendo} />
      <span className="w-36 shrink-0"><Select aria-label="Tipo para lo elegido" value="" disabled={haciendo} onChange={e => aplicar({ tipo: e.target.value }, `tipo ${TIPOS[e.target.value].toLowerCase()}`)}
        options={[{ value: '', label: 'Poner tipo' }, ...Object.entries(TIPOS).map(([value, label]) => ({ value, label }))]} /></span>
    </Barra>
  )
}
