import { forwardRef, useState } from 'react'
import * as D from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { cn } from '@/lib/cn'
import Button from './Button'

const Fondo = forwardRef(function Fondo(p, ref) { return <D.Overlay ref={ref} {...p} className="anim-fade fixed inset-0 z-40 bg-black/45" /> })

// Tocar un aviso flotante (Deshacer, cerrar) no es salir del panel.
const noCerrar = e => { if (e.target.closest?.('[aria-live]')) e.preventDefault() }

// Con una lista desplegada, Escape cierra la lista y no el panel con lo que se llevaba escrito.
const soloLaLista = e => { if (document.activeElement?.matches('[role=combobox][aria-expanded=true]')) e.preventDefault() }

/** Quién abrió el panel. Si fue una opción de un menú, el botón de ese menú: la opción ya no existe al volver. */
function quienAbrio() {
  const el = document.activeElement
  const menu = el?.closest('[role=menu]')
  return menu ? document.getElementById(menu.getAttribute('aria-labelledby')) : el
}

/** Al cerrar, el foco vuelve a donde estaba; sin esto el teclado empieza otra vez desde arriba. */
function useVuelta(open) {
  const [antes, setAntes] = useState({ open: false, origen: null })
  // Se anota al dibujar, no en un efecto: para entonces el menú que lo abrió ya se fue.
  if (open !== antes.open) setAntes({ open, origen: open ? quienAbrio() : antes.origen })
  return e => { e.preventDefault(); if (antes.origen?.isConnected) antes.origen.focus({ preventScroll: true }) }
}

function Cabecera({ title, description }) {
  return (
    <div className="flex items-start gap-4 px-5 pt-5 pb-4 sm:px-6">
      <div className="min-w-0 flex-1">
        <D.Title className="text-lg wrap-anywhere">{title}</D.Title>
        {description ? <D.Description className="mt-1 text-sm text-ink-2">{description}</D.Description> : <D.Description className="sr-only">{title}</D.Description>}
      </div>
      <D.Close asChild><Button variant="ghost" size="sm" icon={X} aria-label="Cerrar" className="-mt-1 -mr-2 [&_svg]:size-5" /></D.Close>
    </div>
  )
}

/** Diálogo centrado para confirmar o editar algo corto. `footer` lleva los botones. */
export function Dialog({ open, onClose, title, description, footer, children, wide = false }) {
  const volver = useVuelta(!!open)
  return (
    <D.Root open={open} onOpenChange={v => !v && onClose()}>
      <D.Portal>
        <Fondo />
        <D.Content onEscapeKeyDown={soloLaLista} onPointerDownOutside={noCerrar} onCloseAutoFocus={volver} className={cn('anim-rise fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-lg bg-surface shadow-float sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-[calc(100vw-2rem)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-lg', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}>
          <Cabecera title={title} description={description} />
          {children && <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 sm:px-6">{children}</div>}
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-rule px-5 py-4 sm:px-6">{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  )
}

/** Panel lateral para el detalle o la edición de una fila. En el teléfono sube desde abajo. */
export function Sheet({ open, onClose, title, description, footer, children }) {
  const volver = useVuelta(!!open)
  return (
    <D.Root open={open} onOpenChange={v => !v && onClose()}>
      <D.Portal>
        <Fondo />
        <D.Content onEscapeKeyDown={soloLaLista} onPointerDownOutside={noCerrar} onCloseAutoFocus={volver} className="anim-sheet fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-lg bg-surface shadow-float sm:inset-y-0 sm:right-0 sm:left-auto sm:max-h-none sm:w-[460px] sm:rounded-none sm:rounded-l-lg">
          <Cabecera title={title} description={description} />
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6 sm:px-6">{children}</div>
          {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-rule px-5 py-4 sm:px-6">{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  )
}
