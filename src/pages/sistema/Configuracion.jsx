import { useEffect, useState } from 'react'
import { Plus, Search, X } from 'lucide-react'
import CategoryPicker from '@/components/CategoryPicker'
import Button from '@/components/ui/Button'
import { Input } from '@/components/ui/Field'
import { Async, Empty } from '@/components/ui/Feedback'
import { Section } from '@/components/ui/Page'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useApi, useCategories } from '@/lib/queries'
import Estado from './Estado'
import { useReversible } from '@/lib/useReversible'

const plano = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const agrupar = valores => [...valores.reduce((m, v) => m.set(v.grupo, [...(m.get(v.grupo) || []), v]), new Map())]

export default function Configuracion() {
  const q = useApi('/config')
  const [texto, setTexto] = useState('')
  const busca = plano(texto.trim())
  return (
    <Async query={q} rows={10}>
      {({ valores, integraciones }) => {
        const grupos = agrupar(valores.filter(v => !busca || plano(`${v.nombre} ${v.ayuda} ${v.grupo}`).includes(busca)))
        return (
          <div className="max-w-4xl space-y-8">
            <span className="relative block sm:w-80">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
              <Input type="search" aria-label="Buscar un ajuste" placeholder="Buscar un ajuste" className="pl-9" value={texto} onChange={e => setTexto(e.target.value)} />
            </span>
            {!grupos.length && <Empty title={`Ningún ajuste dice "${texto.trim()}"`} />}
            {grupos.map(([grupo, filas]) => (
              <Section key={grupo} title={grupo}>
                <div className="border-t border-rule">{filas.map(v => <Ajuste key={v.clave} v={v} />)}</div>
              </Section>
            ))}
            {!busca && <Estado integraciones={integraciones} />}
          </div>
        )
      }}
    </Async>
  )
}

function Ajuste({ v }) {
  const { hacer, haciendo } = useReversible()
  const [error, setError] = useState(null)
  const poner = valor => api(`/config/${v.clave}`, { method: 'PUT', body: { valor } })
  const restaurar = () => api(`/config/${v.clave}`, { method: 'DELETE' })
  // El rechazo del servidor se muestra junto al campo, no en un aviso que se va.
  const guardar = async valor => {
    setError(null)
    try { await poner(valor) } catch (e) { return setError(e.message.replace(`${v.nombre}: `, '')) }
    hacer({ run: async () => {}, texto: `${v.nombre}: guardado`, deshacer: () => (v.modificado ? poner(v.valor) : restaurar()) })
  }
  const Control = CONTROLES[v.tipo]
  const ids = { 'aria-labelledby': `${v.clave}-n`, 'aria-describedby': `${v.clave}-a`, 'aria-invalid': error ? true : undefined }
  return (
    <div className={cn('grid gap-x-6 gap-y-2 border-b border-rule py-4 sm:grid-cols-[1fr_20rem]', v.tipo === 'numero' && 'grid-cols-[1fr_7rem]')}>
      <div className="min-w-0">
        <p id={`${v.clave}-n`} className="font-medium">{v.nombre}</p>
        <p id={`${v.clave}-a`} className="text-sm text-ink-2">{v.ayuda}</p>
      </div>
      <div className="min-w-0">
        <Control v={v} ocupado={haciendo} error={error} setError={setError} onGuardar={guardar} aria={ids} />
        {error && <p role="alert" className="mt-1 text-sm text-bad">{error}</p>}
        {v.modificado && (
          <p className="mt-1 text-sm text-ink-3">
            Por defecto: <PorDefecto v={v} />{' · '}
            <button type="button" className="link" disabled={haciendo} onClick={() => { setError(null); hacer({ run: restaurar, texto: `${v.nombre}: valor por defecto`, deshacer: () => poner(v.valor) }) }}>Restaurar</button>
          </p>
        )}
      </div>
    </div>
  )
}

function PorDefecto({ v }) {
  const { nombre } = useCategories()
  const rubro = id => nombre(id) || `categoría ${id}, que ya no existe`
  if (v.tipo === 'rubro') return rubro(v.por_defecto)
  if (v.tipo === 'rubros') return v.por_defecto.map(rubro).join(', ')
  if (v.tipo === 'lista') return v.por_defecto.join(', ')
  return v.por_defecto === '' ? 'vacío' : String(v.por_defecto)
}

// ── Un control por tipo ─────────────────────────────────────────────────────

function revisarNumero(texto, v) {
  const n = Number(texto)
  if (texto.trim() === '' || !Number.isFinite(n)) return 'Escribe un número'
  if (v.entero && !Number.isInteger(n)) return 'Tiene que ser un número entero'
  if (v.min !== null && n < v.min) return `No puede ser menor que ${v.min}`
  if (v.max !== null && n > v.max) return `No puede ser mayor que ${v.max}`
  return null
}

/** Número o texto: al cambiarlo aparece Guardar; Enter guarda y Escape deshace. */
function Escrito({ v, disabled, ocupado, error, setError, onGuardar, aria }) {
  const [texto, setTexto] = useState(String(v.valor))
  useEffect(() => { setTexto(String(v.valor)) }, [v.valor])
  const esNumero = v.tipo === 'numero'
  const cambio = texto !== String(v.valor)
  const enviar = e => {
    e.preventDefault()
    if (!cambio) return
    const mal = esNumero && revisarNumero(texto, v)
    if (mal) setError(mal)
    else onGuardar(esNumero ? Number(texto) : texto.trim())
  }
  return (
    <form noValidate onSubmit={enviar} className={cn('flex gap-2', esNumero && 'flex-wrap')}>
      <Input {...aria} disabled={disabled} inputMode={esNumero ? 'decimal' : undefined} value={texto} className={esNumero ? 'num sm:max-w-36' : undefined}
        onChange={e => { setTexto(e.target.value); if (error) setError(null) }} onKeyDown={e => { if (e.key === 'Escape' && cambio) { setTexto(String(v.valor)); setError(null) } }} />
      {cambio && <Button type="submit" loading={ocupado}>Guardar</Button>}
    </form>
  )
}

function Rubro({ v, disabled, onGuardar }) {
  const { porId, query } = useCategories()
  return (
    <>
      <CategoryPicker value={v.valor} onChange={onGuardar} clearable={false} allowCreate={false} disabled={disabled} aria-label={v.nombre} />
      {query.data && !porId.has(v.valor) && <p className="mt-1 text-sm text-warn">La categoría guardada ya no existe. Elige otra.</p>}
    </>
  )
}

function Fichas({ items, disabled, onQuitar }) {
  return (
    <ul className="mb-2 flex flex-wrap gap-1.5">
      {items.map(([k, texto, tono]) => (
        <li key={k} className={cn('inline-flex min-h-8 items-center rounded-md bg-sunken pl-2.5 text-sm', tono)}>
          <span className="wrap-anywhere">{texto}</span>
          {disabled ? <span className="w-2.5" /> : <button type="button" aria-label={`Quitar ${texto}`} onClick={() => onQuitar(k)} className="rounded-sm p-2 text-ink-3 hover:text-ink"><X className="size-3.5" /></button>}
        </li>
      ))}
    </ul>
  )
}

function Rubros({ v, disabled, onGuardar }) {
  const { nombre, query } = useCategories()
  return (
    <>
      {query.data && <Fichas disabled={disabled} items={v.valor.map(id => [id, nombre(id) || 'Categoría que ya no existe', !nombre(id) && 'text-warn'])} onQuitar={id => onGuardar(v.valor.filter(x => x !== id))} />}
      {!disabled && <CategoryPicker value={null} allowCreate={false} placeholder="Agregar categoría" aria-label={`Agregar a ${v.nombre}`} onChange={id => { if (id && !v.valor.includes(id)) onGuardar([...v.valor, id]) }} />}
    </>
  )
}

function Lista({ v, disabled, onGuardar, aria }) {
  const [texto, setTexto] = useState('')
  const agregar = e => {
    e.preventDefault()
    const t = texto.trim().toUpperCase()
    if (t && !v.valor.includes(t)) onGuardar([...v.valor, t])
    setTexto('')
  }
  return (
    <>
      <Fichas disabled={disabled} items={v.valor.map(t => [t, t])} onQuitar={t => onGuardar(v.valor.filter(x => x !== t))} />
      {!disabled && (
        <form onSubmit={agregar} className="flex gap-2">
          <Input {...aria} aria-labelledby={undefined} aria-label={`Agregar a ${v.nombre}`} placeholder="Agregar texto" value={texto} onChange={e => setTexto(e.target.value)} />
          {texto.trim() && <Button type="submit" icon={Plus} aria-label="Agregar" />}
        </form>
      )}
    </>
  )
}

const CONTROLES = { numero: Escrito, texto: Escrito, rubro: Rubro, rubros: Rubros, lista: Lista }
