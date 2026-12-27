import { useState } from 'react'
import { Check, Trash2, Undo2 } from 'lucide-react'
import TransactionEditor from '@/components/TransactionEditor'
import { Amount } from '@/components/ui/Amount'
import Button from '@/components/ui/Button'
import { Async, Empty, useFeedback } from '@/components/ui/Feedback'
import { Section } from '@/components/ui/Page'
import Status from '@/components/ui/Status'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { fecha, money, numero, plural } from '@/lib/format'
import { useAction, useApi } from '@/lib/queries'
import { useReversible } from '@/lib/useReversible'

const SEVERIDAD = { alta: ['bad', 'Importante'], media: ['warn', 'Dudoso'], baja: ['idle', 'Por si acaso'] }
const MOTIVO = {
  duplicado: h => `El mismo cargo ${plural(h.movimientos.length, 'vez', 'veces')} el mismo día`,
  rafaga: h => `${plural(h.movimientos.length, 'cargo', 'cargos')} del mismo comercio en un día`,
  atipico: h => `${numero(h.veces)} veces lo normal en ${h.movimientos[0].cuenta}, que es ${money(h.promedio)}`,
  sin_categoria: () => 'Gasto grande sin categoría',
  redondo: () => 'Gasto grande en cifra redonda',
}

/** Cargos que se salen de lo normal. Cada uno se corrige o se da por visto. */
export default function Revisar() {
  const { get, buildTo } = useUrlFilters()
  const { confirm } = useFeedback()
  const { hacer } = useReversible()
  const [editando, setEditando] = useState(null)
  const conVistos = get('vistos') === '1'
  const q = useApi('/revision', conVistos ? { vistos: 1 } : undefined)
  const borrar = useAction(id => api(`/movimientos/${id}`, { method: 'DELETE' }), { ok: 'Movimiento borrado' })

  const marcar = (h, visto) => {
    const poner = v => api('/revision', { method: 'PUT', body: { claves: [h.clave], visto: v } })
    hacer({ run: () => poner(visto), texto: visto ? 'Marcado como revisado' : 'Vuelve a estar por revisar', deshacer: () => poner(!visto) })
  }
  const pedirBorrar = async m => {
    if (await confirm({ title: '¿Borrar el movimiento repetido?', body: `${m.concepto}, ${fecha(m.fecha)}, ${money(m.monto, m.moneda, 2)}. Dejará de contar en los totales. No se puede deshacer.`, action: 'Borrar', danger: true })) borrar.mutate(m.id)
  }

  return (
    <Async query={q} rows={8}>
      {d => (
        <Section title={`Últimos ${d.dias} días`} actions={d.revisados > 0 && <Button size="sm" variant="ghost" to={buildTo({ vistos: conVistos ? null : 1 })}>{conVistos ? 'Ocultar revisados' : `Ver ${plural(d.revisados, 'revisado', 'revisados')}`}</Button>}>
          {!d.hallazgos.length ? <Empty title="Nada fuera de lo normal">No hay cargos repetidos ni montos raros en este período.</Empty> : (
            <ul>
              {d.hallazgos.map(h => (
                <li key={h.clave} className={cn('grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 border-t border-rule py-3 first:border-t-0 md:grid-cols-[8rem_minmax(0,1fr)_auto]', h.visto && 'text-ink-2')}>
                  <Status tone={h.visto ? 'idle' : SEVERIDAD[h.severidad][0]} className="md:mt-0.5">{h.visto ? 'Revisado' : SEVERIDAD[h.severidad][1]}</Status>
                  <div className="order-3 col-span-full min-w-0 md:order-none md:col-span-1">
                    <p className="text-ink-2">{MOTIVO[h.regla](h)}</p>
                    <ul>
                      {h.movimientos.map(m => (
                        <li key={m.id} className="flex items-baseline gap-2">
                          <button type="button" onClick={() => setEditando(m.id)} className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 rounded-sm py-1 text-left hover:bg-sunken">
                            <span className="min-w-0"><span className="font-medium wrap-anywhere">{m.concepto || 'Sin concepto'}</span> <span className="block text-sm text-ink-3 md:inline">{fecha(m.fecha)}, {m.cuenta}{m.terminal !== m.cuenta && h.regla === 'duplicado' && ` (${m.terminal})`}{m.es_aviso && ', por confirmar'}</span></span>
                            <Amount value={m.monto} currency={m.moneda} />
                          </button>
                          {h.regla === 'duplicado' && (m.es_aviso ? <span className="w-8 shrink-0" /> : <Button size="sm" variant="ghost" icon={Trash2} aria-label={`Borrar este de ${m.terminal}`} onClick={() => pedirBorrar(m)} />)}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <Button size="sm" icon={h.visto ? Undo2 : Check} onClick={() => marcar(h, !h.visto)}>{h.visto ? 'Volver a revisar' : 'Revisado'}</Button>
                </li>
              ))}
            </ul>
          )}
          {editando !== null && <TransactionEditor transactionId={editando} onClose={() => setEditando(null)} />}
        </Section>
      )}
    </Async>
  )
}
