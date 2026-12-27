import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Pencil, Plus, Search, Trash2 } from 'lucide-react'
import CategoryPicker from '@/components/CategoryPicker'
import Button from '@/components/ui/Button'
import Combobox from '@/components/ui/Combobox'
import { Dialog, Sheet } from '@/components/ui/Dialog'
import { Async, Empty } from '@/components/ui/Feedback'
import { Field, Input } from '@/components/ui/Field'
import { Menu } from '@/components/ui/Menu'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { plural } from '@/lib/format'
import { useAction, useCategories } from '@/lib/queries'

const COLOR_NUEVA = '#7a8794'
const plano = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')

export default function Categorias() {
  const { lista, porId, raiz, query } = useCategories()
  const [texto, setTexto] = useState('')
  const [editando, setEditando] = useState(null)
  const [borrando, setBorrando] = useState(null)
  const hijas = id => lista.filter(c => c.parent_id === id)
  const total = c => c.movimientos + hijas(c.id).reduce((a, h) => a + total(h), 0)
  const busca = plano(texto.trim())
  const coincide = c => plano(c.nombre).includes(busca) || hijas(c.id).some(coincide)

  // Una madre que coincide muestra todas sus hijas; si coincide una hija, solo esa.
  const fila = (c, nivel, madreCoincide) => {
    const propia = madreCoincide || plano(c.nombre).includes(busca)
    const n = total(c)
    return (
      <li key={c.id}>
        <div className={cn('flex items-center gap-3 border-b border-rule py-1.5', nivel === 0 && 'font-medium')} style={{ paddingLeft: `${nivel * 2.25}rem` }}>
          <button type="button" onClick={() => setEditando(c)} className="flex min-h-9 min-w-0 flex-1 items-center gap-2.5 rounded-sm text-left hover:text-accent">
            {nivel === 0 && <span className="size-2.5 shrink-0 rounded-full" style={{ background: c.color || 'var(--series-rest)' }} aria-hidden />}
            <span className="min-w-0 wrap-anywhere">{c.nombre}</span>
          </button>
          {n > 0 && <Link to={`/movimientos?categoria=${c.id}&periodo=todo`} className="link text-sm font-normal whitespace-nowrap">{plural(n, 'movimiento', 'movimientos')}</Link>}
          <Menu items={[
            { label: 'Editar', icon: Pencil, onSelect: () => setEditando(c) },
            { label: 'Agregar subcategoría', icon: Plus, onSelect: () => setEditando({ parent_id: c.id }) },
            null, { label: 'Borrar', icon: Trash2, danger: true, onSelect: () => setBorrando({ ...c, n, hijas: hijas(c.id).length }) },
          ]} label={`Acciones de ${c.nombre}`} />
        </div>
        {hijas(c.id).length > 0 && <ul>{hijas(c.id).filter(h => propia || coincide(h)).map(h => fila(h, nivel + 1, propia))}</ul>}
      </li>
    )
  }

  return (
    <Async query={query} rows={10}>
      {() => {
        const visibles = raiz.filter(coincide)
        return (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
                <Input type="search" aria-label="Buscar categoría" placeholder="Buscar categoría" value={texto} onChange={e => setTexto(e.target.value)} className="pl-9" />
              </span>
              <Button variant="primary" icon={Plus} className="ml-auto" onClick={() => setEditando({})}>Agregar categoría</Button>
            </div>
            {visibles.length ? <ul className="border-t border-rule">{visibles.map(c => fila(c, 0, false))}</ul> : <Empty title={texto ? 'Ninguna categoría coincide' : 'Todavía no hay categorías'} />}
            {editando && <Editor cat={editando} lista={lista} porId={porId} onClose={() => setEditando(null)} />}
            {borrando && <Borrar cat={borrando} onClose={() => setBorrando(null)} />}
          </>
        )
      }}
    </Async>
  )
}

function Editor({ cat, lista, porId, onClose }) {
  const nueva = !cat.id
  const { opciones } = useCategories()
  const [nombre, setNombre] = useState(cat.nombre || '')
  const [padre, setPadre] = useState(cat.parent_id || null)
  const [color, setColor] = useState(cat.color || COLOR_NUEVA)
  const dentro = id => { for (let c = porId.get(id); c; c = porId.get(c.parent_id)) if (c.id === cat.id) return true; return false }
  const guardar = useAction(() => {
    const body = { nombre, parent_id: padre, ...(padre ? {} : { color }) }
    return nueva ? api('/categorias', { body }) : api(`/categorias/${cat.id}`, { method: 'PUT', body })
  }, { ok: nueva ? 'Categoría creada' : 'Categoría guardada', onSuccess: onClose })
  const tieneHijas = !nueva && lista.some(c => c.parent_id === cat.id)
  return (
    <Sheet open onClose={onClose} title={nueva ? (cat.parent_id ? `Agregar en ${porId.get(cat.parent_id)?.nombre}` : 'Agregar categoría') : cat.nombre}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="categoria" loading={guardar.isPending} disabled={!nombre.trim()}>{nueva ? 'Agregar categoría' : 'Guardar categoría'}</Button></>}>
      <form id="categoria" className="flex flex-col gap-5" onSubmit={e => { e.preventDefault(); guardar.mutate() }}>
        <Field label="Nombre"><Input value={nombre} maxLength={80} autoFocus={nueva} onChange={e => setNombre(e.target.value)} /></Field>
        <Field label="Dentro de" optional hint={tieneHijas && padre !== (cat.parent_id || null) ? 'Sus subcategorías se mueven con ella.' : undefined}>
          <Combobox value={padre} onChange={setPadre} options={opciones.filter(o => nueva || !dentro(o.value))} placeholder="Ninguna: es principal" />
        </Field>
        {!padre && <Field label="Color"><Input type="color" value={color} onChange={e => setColor(e.target.value)} className="max-w-20 cursor-pointer p-1" /></Field>}
      </form>
    </Sheet>
  )
}

function Borrar({ cat, onClose }) {
  const [destino, setDestino] = useState(null)
  const enUso = cat.n > 0 || cat.hijas > 0
  const borrar = useAction(() => api(`/categorias/${cat.id}`, { method: 'DELETE', params: { destino } }), { ok: `"${cat.nombre}" se borró`, onSuccess: onClose })
  const tiene = [cat.movimientos > 0 && plural(cat.movimientos, 'movimiento', 'movimientos'), cat.hijas > 0 && plural(cat.hijas, 'subcategoría', 'subcategorías')].filter(Boolean).join(' y ')
  return (
    <Dialog open onClose={onClose} title={`¿Borrar "${cat.nombre}"?`} description={tiene ? `Tiene ${tiene}. No se puede deshacer.` : 'No se puede deshacer.'}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="danger" loading={borrar.isPending} disabled={enUso && !destino} onClick={() => borrar.mutate()}>Borrar</Button></>}>
      {/* La lista del campo se abre hacia abajo: sin este alto quedaría cortada por el borde del diálogo */}
      <div className="min-h-56">
        <Field label="Pasar lo suyo a" optional={!enUso} hint="Movimientos, reglas y facturas. Su presupuesto no se traslada."><CategoryPicker value={destino} onChange={setDestino} exclude={cat.id} /></Field>
      </div>
    </Dialog>
  )
}
