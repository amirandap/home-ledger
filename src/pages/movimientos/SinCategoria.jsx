import { useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, Sparkles } from 'lucide-react'
import CategoryPicker from '@/components/CategoryPicker'
import DataTable from '@/components/DataTable'
import { Amount } from '@/components/ui/Amount'
import Button from '@/components/ui/Button'
import { Async, Empty, useFeedback } from '@/components/ui/Feedback'
import { Checkbox } from '@/components/ui/Field'
import { api, query } from '@/lib/api'
import { fecha, numero, pct, plural } from '@/lib/format'
import { useAction, useApi, useCategories } from '@/lib/queries'
import { useReversible } from '@/lib/useReversible'
import { Barra, HACIA_ARRIBA } from './BarraLote'

const FUENTE = { regla: 'regla', historial: 'historial' }

/**
 * Categorizar por comercio: cada fila es un comercio con todos sus movimientos
 * pendientes. Aceptar la sugerencia o elegir una categoría la aplica al momento
 * (con Deshacer) y la fila se va.
 */
export default function SinCategoria() {
  const ir = useNavigate()
  const { toast } = useFeedback()
  const { nombre } = useCategories()
  const { hacer, haciendo } = useReversible()
  const q = useApi('/movimientos/grupos')
  const ia = useApi('/ia', undefined, { staleTime: Infinity })
  const [elegidos, setElegidos] = useState(new Set())
  const [conRegla, setConRegla] = useState(false)
  const [deIa, setDeIa] = useState(new Map())
  const [enCurso, setEnCurso] = useState(new Set())

  const filas = useMemo(() => (q.data?.grupos || []).map(g => {
    const s = g.sugerida || deIa.get(g.comercio)
    return { ...g, id: g.comercio, ocupado: enCurso.has(g.comercio), sugerida: s && nombre(s.categoria_id) ? { ...s, nombre: nombre(s.categoria_id) } : null }
  }), [q.data, deIa, enCurso, nombre])
  const elegidas = filas.filter(f => elegidos.has(f.id))
  const conSugerencia = filas.filter(f => f.sugerida)
  const sinSugerencia = filas.filter(f => !f.sugerida)

  /** `lista`: [[fila, categoria_id]] */
  const asignar = (lista, destino) => hacer({
    run: async () => {
      setEnCurso(s => new Set([...s, ...lista.map(([f]) => f.id)]))
      try {
        return await api('/movimientos/grupos', { method: 'PUT', body: { grupos: lista.map(([f, categoria_id]) => ({ comercio: f.comercio, categoria_id, regla: conRegla && f.patron ? f.patron : null })) } })
      } finally { setEnCurso(s => new Set([...s].filter(id => !lista.some(([f]) => f.id === id)))) }
    },
    texto: r => `${plural(r.cambiados, 'movimiento pasó', 'movimientos pasaron')} a ${destino}${r.reglas.length ? ` y ${plural(r.reglas.length, 'regla creada', 'reglas creadas')}` : ''}`,
    deshacer: async r => {
      for (const id of r.reglas) await api(`/reglas/${id}`, { method: 'DELETE' })
      for (const x of r.reglas_antes) await api(`/reglas/${x.id}`, { method: 'PUT', body: { categoria_id: x.categoria_id, enabled: x.enabled } })
      if (r.ids.length) await api('/movimientos', { method: 'PUT', body: { ids: r.ids, categoria_id: null } })
    },
    luego: () => setElegidos(s => new Set([...s].filter(id => !lista.some(([f]) => f.id === id)))),
  })
  const elegir = useRef()
  elegir.current = (f, id) => {
    // Con el teclado se sigue de largo: la fila desaparece y el foco pasa a la de abajo.
    if (window.event?.type === 'keydown') document.activeElement?.closest('tr')?.nextElementSibling?.querySelector('[role=combobox]')?.focus()
    asignar([[f, id]], nombre(id) || 'la categoría nueva')
  }

  const sugerir = useAction(() => api('/ia/sugerir', { body: { comercios: sinSugerencia.slice(0, ia.data.lote).map(f => f.comercio) } }), {
    onSuccess: r => {
      setDeIa(m => new Map([...m, ...r.sugerencias.map(s => [s.comercio, { categoria_id: s.categoria_id, por: 'ia', confianza: s.confianza }])]))
      setElegidos(new Set(r.sugerencias.map(s => s.comercio)))
      toast(r.sugerencias.length ? `${plural(r.sugerencias.length, 'sugerencia', 'sugerencias')} de la IA. Quita las que no van y aplica el resto.` : 'La IA no reconoció ninguno de estos comercios', r.sugerencias.length ? undefined : 'error')
    },
  })

  // Columnas estables: si cambian en cada dibujo las celdas se vuelven a montar y el campo pierde el foco.
  const columnas = useMemo(() => [
    { id: 'comercio', header: 'Comercio', accessorFn: f => f.comercio || 'Sin concepto', meta: { mobile: 'title', wrap: true, width: 'w-full min-w-48' }, cell: c => {
      const { n, patron, fecha: ultima, cuentas: [una, ...mas] } = c.row.original
      return (
        <span className="wrap-anywhere">{c.getValue()}
          <span className="block text-sm font-normal text-ink-3"><span className="fila-tabla:hidden">{plural(n, 'vez', 'veces')}, </span>{fecha(ultima)}<span className="fila-tarjeta:hidden">{una && `, ${una}`}{mas.length > 0 && ` y ${mas.length} más`}</span></span>
          {conRegla && patron && <span className="block text-sm font-normal text-ink-2">Regla: contiene “{patron}”</span>}
        </span>
      )
    } },
    { id: 'n', header: 'Veces', accessorKey: 'n', meta: { align: 'right', mobile: 'hide' }, cell: c => <span className="num">{numero(c.getValue())}</span> },
    { id: 'monto', header: 'Monto', accessorFn: f => Math.abs(f.total_dop), meta: { align: 'right', mobile: 'value' }, cell: c => <Amount value={c.row.original.monto.valor} currency={c.row.original.monto.moneda} /> },
    { id: 'categoria', header: 'Categoría', enableSorting: false, accessorFn: f => f.sugerida?.nombre || 'pendiente', meta: { width: 'w-64 xl:w-84' }, cell: c => <Decidir fila={c.row.original} onElegir={(f, id) => elegir.current(f, id)} /> },
  ], [conRegla])

  return (
    <Async query={q} rows={8}>
      {d => (!d.grupos.length ? <Empty title="Todo tiene categoría">Cuando llegue algo que no reconozcas, sale aquí agrupado por comercio.</Empty> : (
        <>
          <DataTable label="Comercios sin categoría" data={filas} columns={columnas} searchable searchPlaceholder="Buscar comercio" selectable selected={elegidos} onSelect={setElegidos} empty="Ningún comercio coincide"
            onRowClick={f => f.comercio && ir({ pathname: '/movimientos', search: query({ comercio: f.comercio, categoria: 'ninguna', avisos: 1 }) })}
            toolbar={<>
              <Checkbox label="Crear regla al categorizar" checked={conRegla} onChange={e => setConRegla(e.target.checked)} className="mr-auto md:ml-2" />
              {ia.data?.disponible && sinSugerencia.length > 0 && <Button icon={Sparkles} loading={sugerir.isPending} onClick={() => sugerir.mutate()}>{sugerir.isPending ? 'Consultando a la IA' : 'Sugerir con IA'}</Button>}
              {conSugerencia.length > 1 && <Button onClick={() => setElegidos(new Set(conSugerencia.map(f => f.id)))}>Elegir {numero(conSugerencia.length)} con sugerencia</Button>}
            </>} />
          {d.total > d.grupos.length && <p className="mt-3 text-sm text-ink-3">Se muestran los {numero(d.grupos.length)} de mayor monto de {numero(d.total)}.</p>}
          {elegidas.length > 0 && (
            <Barra n={elegidas.length} nombre={['comercio elegido', 'comercios elegidos']} onClear={() => setElegidos(new Set())}>
              {elegidas.some(f => f.sugerida) && <Button variant="primary" icon={Check} loading={haciendo} onClick={() => { const l = elegidas.filter(f => f.sugerida); asignar(l.map(f => [f, f.sugerida.categoria_id]), l.length === 1 ? l[0].sugerida.nombre : 'su categoría sugerida') }}>Aplicar {numero(elegidas.filter(f => f.sugerida).length)}<span className="hidden sm:inline"> {elegidas.filter(f => f.sugerida).length === 1 ? 'sugerencia' : 'sugerencias'}</span></Button>}
              <CategoryPicker aria-label="Categoría para los elegidos" placeholder="Poner a todos" className={`min-w-0 flex-1 md:w-72 ${HACIA_ARRIBA}`} value={null} disabled={haciendo} onChange={id => id && asignar(elegidas.map(f => [f, id]), nombre(id) || 'la categoría nueva')} />
            </Barra>
          )}
        </>
      ))}
    </Async>
  )
}

function Decidir({ fila, onElegir }) {
  const s = fila.sugerida
  return (
    <span className="flex w-[calc(100cqw-1.75rem)] flex-wrap items-center gap-2 fila-tarjeta:mt-1.5 fila-tabla:w-64 fila-tabla:flex-nowrap xl:w-84">
      {s && (
        <span className="flex min-w-0 items-center gap-2 fila-tarjeta:w-full">
          <Button size="sm" icon={Check} title={s.nombre} disabled={fila.ocupado} onClick={() => onElegir(fila, s.categoria_id)} className="min-w-0 shrink border-accent/50 text-accent"><span className="truncate">{s.nombre}</span></Button>
          <span className="text-sm whitespace-nowrap text-ink-3 fila-tabla:max-xl:hidden">{s.por === 'ia' ? `IA, ${pct(s.confianza * 100)}` : FUENTE[s.por]}</span>
        </span>
      )}
      <CategoryPicker size="sm" aria-label={`Categoría de ${fila.comercio || 'sin concepto'}`} placeholder={s ? 'Otra' : 'Elegir categoría'} className={s ? 'w-full fila-tabla:ml-auto fila-tabla:w-24 fila-tabla:shrink-0' : 'w-full'} value={null} disabled={fila.ocupado} onChange={id => id && onElegir(fila, id)} />
    </span>
  )
}
