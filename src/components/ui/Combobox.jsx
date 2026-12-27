import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, ChevronsUpDown, Plus, X } from 'lucide-react'
import { cn } from '@/lib/cn'
import { claseControl, useControl } from './Field'

const plano = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')

/**
 * Lista con búsqueda. `options`: [{ value, label, group?, detail? }]. Busca sin
 * acentos en label, group y detail. Con `onCreate` ofrece crear lo que se escribió.
 */
export default function Combobox({ value, onChange, options, placeholder = 'Elegir', clearable = true, onCreate, createLabel = 'Crear', size = 'md', className, disabled, 'aria-label': ariaLabel }) {
  const control = useControl({})
  const listaId = useId()
  const [abierto, setAbierto] = useState(false)
  const [texto, setTexto] = useState('')
  const [activo, setActivo] = useState(0)
  const raiz = useRef(null)
  const lista = useRef(null)
  const elegido = options.find(o => o.value === value)

  const visibles = useMemo(() => {
    const t = plano(texto.trim())
    const r = t ? options.filter(o => plano(`${o.group || ''} ${o.label} ${o.detail || ''}`).includes(t)) : options
    return r.slice(0, 200)
  }, [options, texto])
  const puedeCrear = onCreate && texto.trim() && !options.some(o => plano(o.label) === plano(texto.trim()))
  const total = visibles.length + (puedeCrear ? 1 : 0)

  useEffect(() => { setActivo(0) }, [texto])
  useEffect(() => { lista.current?.querySelector('[data-activo]')?.scrollIntoView({ block: 'nearest' }) }, [activo, abierto])

  const cerrar = () => { setAbierto(false); setTexto('') }
  const elegir = i => {
    if (i < visibles.length) { if (visibles[i]) onChange(visibles[i].value) } else if (puedeCrear) onCreate(texto.trim())
    cerrar()
  }
  const tecla = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!abierto) return setAbierto(true)
      setActivo(a => (total ? (a + (e.key === 'ArrowDown' ? 1 : -1) + total) % total : 0))
    } else if (e.key === 'Enter' && abierto) { e.preventDefault(); if (total) elegir(activo) }
    else if (e.key === 'Escape' && abierto) { e.stopPropagation(); e.nativeEvent.stopImmediatePropagation?.(); cerrar() }
  }

  return (
    <div ref={raiz} className={cn('relative', className)} onBlur={e => { if (!raiz.current.contains(e.relatedTarget)) cerrar() }}>
      <input
        {...control} role="combobox" aria-expanded={abierto} aria-controls={listaId} aria-autocomplete="list" aria-label={ariaLabel}
        aria-activedescendant={abierto && total ? `${listaId}-${activo}` : undefined} autoComplete="off" disabled={disabled}
        value={abierto ? texto : elegido ? (elegido.group ? `${elegido.group} / ${elegido.label}` : elegido.label) : ''}
        placeholder={abierto && elegido ? elegido.label : placeholder}
        onFocus={() => setAbierto(true)} onClick={() => setAbierto(true)} onChange={e => { setTexto(e.target.value); setAbierto(true) }} onKeyDown={tecla}
        className={cn(claseControl, 'pr-9 text-ellipsis', size === 'sm' ? 'h-8 text-sm' : 'h-10')}
      />
      {clearable && value != null && value !== '' && !disabled
        ? <button type="button" aria-label="Quitar selección" onClick={() => { onChange(null); cerrar() }} className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-sm p-1 text-ink-3 hover:text-ink"><X className="size-4" /></button>
        : <ChevronsUpDown aria-hidden className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-ink-3" />}
      {abierto && (
        <ul ref={lista} id={listaId} role="listbox" className="anim-fade absolute z-50 mt-1 max-h-72 w-full min-w-56 overflow-y-auto rounded-md border border-rule bg-surface p-1 shadow-float">
          {visibles.map((o, i) => {
            return (
              <li key={o.value} id={`${listaId}-${i}`} role="option" aria-selected={o.value === value} data-activo={i === activo || undefined}
                onMouseDown={e => { e.preventDefault(); elegir(i) }} onMouseMove={() => setActivo(i)}
                className={cn('flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-1.5 text-base', i === activo && 'bg-sunken')}>
                <span className="min-w-0 flex-1">
                  {o.group ? <span className="text-ink-3">{o.group} / </span> : null}{o.label}
                  {o.detail && <span className="block text-sm text-ink-3">{o.detail}</span>}
                </span>
                {o.value === value && <Check className="size-4 shrink-0 text-accent" aria-hidden />}
              </li>
            )
          })}
          {puedeCrear && (
            <li id={`${listaId}-${visibles.length}`} role="option" aria-selected={false} data-activo={activo === visibles.length || undefined}
              onMouseDown={e => { e.preventDefault(); elegir(visibles.length) }} onMouseMove={() => setActivo(visibles.length)}
              className={cn('flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-1.5 text-base text-accent', activo === visibles.length && 'bg-sunken')}>
              <Plus className="size-4" aria-hidden />{createLabel} “{texto.trim()}”
            </li>
          )}
          {!total && <li className="px-2.5 py-2 text-ink-3">Sin resultados</li>}
        </ul>
      )}
    </div>
  )
}
