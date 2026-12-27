import { createContext, useCallback, useContext, useRef, useState } from 'react'
import { CircleAlert, CircleCheck, X } from 'lucide-react'
import { cn } from '@/lib/cn'
import Button from './Button'
import { Dialog } from './Dialog'

const Ctx = createContext(null)

/**
 * Avisos breves y confirmaciones. Reemplaza a alert() y confirm().
 *
 *   const { toast, confirm } = useFeedback()
 *   toast('Guardado')                       toast(err.message, 'error')
 *   toast('Marcada como pagada', { action: { label: 'Deshacer', run } })
 *   if (await confirm({ title: 'Eliminar "Luz"', body: '…', action: 'Eliminar', danger: true })) …
 */
export const useFeedback = () => useContext(Ctx)

export function FeedbackProvider({ children }) {
  const [avisos, setAvisos] = useState([])
  const [pregunta, setPregunta] = useState(null)
  const n = useRef(0)

  const cerrar = useCallback(id => setAvisos(a => a.filter(x => x.id !== id)), [])
  const toast = useCallback((texto, opciones) => {
    const { tipo = 'ok', action } = typeof opciones === 'string' ? { tipo: opciones } : opciones || {}
    const id = ++n.current
    setAvisos(a => [...a.slice(-2), { id, texto, tipo, action }])
    setTimeout(() => cerrar(id), tipo === 'error' || action ? 9000 : 4000)
  }, [cerrar])
  const confirm = useCallback(p => new Promise(resolver => setPregunta({ ...p, resolver })), [])
  const responder = v => { pregunta?.resolver(v); setPregunta(null) }

  return (
    <Ctx.Provider value={{ toast, confirm }}>
      {children}
      <Dialog open={!!pregunta} onClose={() => responder(false)} title={pregunta?.title} description={pregunta?.body}
        footer={<>
          <Button onClick={() => responder(false)}>Cancelar</Button>
          <Button variant={pregunta?.danger ? 'danger' : 'primary'} onClick={() => responder(true)}>{pregunta?.action || 'Continuar'}</Button>
        </>} />
      <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-[calc(5rem+var(--barra,0px))] z-60 flex flex-col items-center gap-2 md:bottom-[calc(1.5rem+var(--barra,0px))]">
        {avisos.map(a => (
          <div key={a.id} role={a.tipo === 'error' ? 'alert' : undefined} className="anim-rise pointer-events-auto flex max-w-lg items-center gap-3 rounded-md bg-ink py-2.5 pr-2 pl-4 text-base text-page shadow-float">
            {a.tipo === 'error' ? <CircleAlert className="size-5 shrink-0" aria-hidden /> : <CircleCheck className="size-5 shrink-0" aria-hidden />}
            <span className="min-w-0 wrap-anywhere">{a.texto}</span>
            {a.action && <button type="button" className="shrink-0 rounded-sm px-2 py-1 font-semibold underline underline-offset-3" onClick={() => { a.action.run(); cerrar(a.id) }}>{a.action.label}</button>}
            <button type="button" aria-label="Cerrar aviso" className="shrink-0 rounded-sm p-1.5 opacity-70 hover:opacity-100" onClick={() => cerrar(a.id)}><X className="size-4" /></button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  )
}

/** Barras grises mientras carga. `rows` imita la altura del contenido final. */
export function Skeleton({ rows = 4, className }) {
  return (
    <div role="status" className={cn('flex animate-pulse flex-col gap-3', className)}>
      <span className="sr-only">Cargando</span>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="h-5 rounded-sm bg-sunken" style={{ width: `${[100, 86, 94, 72][i % 4]}%` }} />)}
    </div>
  )
}

export function ErrorState({ error, onRetry, className }) {
  return (
    <div role="alert" className={cn('flex flex-wrap items-center gap-3 rounded-md bg-bad-soft px-4 py-3 text-base', className)}>
      <CircleAlert className="size-5 shrink-0 text-bad" aria-hidden />
      <span className="min-w-0 flex-1 wrap-anywhere">{error?.message || 'No se pudo cargar'}</span>
      {onRetry && <Button size="sm" onClick={() => onRetry()}>Reintentar</Button>}
    </div>
  )
}

/** Lista vacía: dice por qué y qué hacer. */
export function Empty({ title, children, action, className }) {
  return (
    <div className={cn('py-8', className)}>
      <p className="font-medium">{title}</p>
      {children && <p className="mt-1 max-w-prose text-ink-2">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

/** Resuelve carga y error de una consulta: <Async query={q}>{datos => …}</Async> */
export function Async({ query: q, rows, children }) {
  if (q.data !== undefined) return children(q.data)
  if (q.isError) return <ErrorState error={q.error} onRetry={q.refetch} />
  return <Skeleton rows={rows} />
}
