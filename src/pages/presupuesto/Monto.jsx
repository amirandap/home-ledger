import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/cn'
import { numero } from '@/lib/format'
import { Input } from '@/components/ui/Field'

const texto = v => (v ? numero(v, Number.isInteger(v) ? 0 : 2) : '')

/** Monto que se cambia en la misma fila. Guarda con Enter o al salir; Escape lo deja como estaba. `onSave` devuelve una promesa: si falla, vuelve el monto anterior. */
export default function Monto({ value, onSave, placeholder, prefijo = 'RD$', className, ...p }) {
  const [t, setT] = useState(texto(value))
  const cancelado = useRef(false)
  useEffect(() => setT(texto(value)), [value])
  const n = t.trim() === '' ? null : Number(t.replace(/,/g, ''))
  const malo = n !== null && !(n >= 0)
  const guardar = () => {
    if (cancelado.current) { cancelado.current = false; return }
    if (malo) return
    setT(texto(n))
    if ((n || null) !== (value || null)) onSave(n || null).catch(() => setT(texto(value)))
  }
  return (
    <span className={cn('relative block', className)}>
      <span aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-sm text-ink-3">{prefijo}</span>
      <Input size="sm" inputMode="decimal" autoComplete="off" value={t} placeholder={placeholder} aria-invalid={malo || undefined} className="num pr-2.5 pl-10 text-right" {...p}
        onChange={e => setT(e.target.value)} onFocus={e => e.target.select()} onBlur={guardar}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') { cancelado.current = true; setT(texto(value)); e.currentTarget.blur() }
        }} />
    </span>
  )
}
