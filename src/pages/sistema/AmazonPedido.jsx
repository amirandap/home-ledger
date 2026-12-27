import { ExternalLink } from 'lucide-react'
import CategoryPicker from '@/components/CategoryPicker'
import { Amount } from '@/components/ui/Amount'
import Button from '@/components/ui/Button'
import { Sheet } from '@/components/ui/Dialog'
import { Async } from '@/components/ui/Feedback'
import { Section } from '@/components/ui/Page'
import { api } from '@/lib/api'
import { fecha, fechaLarga, mayuscula, money } from '@/lib/format'
import { useApi, useCategories } from '@/lib/queries'
import { useReversible } from '@/lib/useReversible'

export const fijarCargos = pares => api('/amazon/pedidos', { method: 'PUT', body: { pares } })
export const ponerCategoria = (ids, categoriaId) => api('/amazon/articulos', { method: 'PUT', body: { ids, categoria_id: categoriaId } })
/** [[categoria_id, ids de artículos]] de como están ahora, para poder deshacer. */
export const articulosPorCategoria = pedidos => [...pedidos.flatMap(p => p.articulos).reduce((m, i) => m.set(i.categoria_id, [...(m.get(i.categoria_id) || []), i.id]), new Map())]

/** Un pedido: sus artículos con su categoría, y qué cargo del banco lo pagó. */
export default function AmazonPedido({ id, onClose }) {
  const q = useApi(`/amazon/pedidos/${id}`)
  const p = q.data
  return (
    <Sheet open onClose={onClose} title={p ? money(p.total, p.moneda, 2) : 'Pedido'} description={p && `${mayuscula(fechaLarga(p.fecha))} de ${p.fecha.slice(0, 4)}`}>
      <Async query={q}>{() => <Detalle p={p} />}</Async>
    </Sheet>
  )
}

function Detalle({ p }) {
  const { nombre } = useCategories()
  const { hacer, haciendo } = useReversible()
  const candidatos = useApi(`/amazon/pedidos/${p.id}/cargos`, undefined, { enabled: !p.cancelado })
  const actuales = p.cargos.map(c => c.id)
  const antes = { id: p.id, cargos: actuales, contar: p.cuenta }
  const cambiar = (cambio, texto) => hacer({ run: () => fijarCargos([{ id: p.id, ...cambio }]), texto, deshacer: () => fijarCargos([antes]) })
  const cobrado = p.cargos.reduce((a, c) => a + (c.moneda === p.moneda ? -c.monto : NaN), 0)
  const falta = p.total - cobrado

  return (
    <div className="space-y-6">
      <Section title={p.articulos.length === 1 ? 'Artículo' : 'Artículos'}>
        <ul className="border-t border-rule">
          {p.articulos.map(i => (
            <li key={i.id} className="border-b border-rule py-3">
              <div className="mb-2 flex items-baseline justify-between gap-4">
                <span className="min-w-0 wrap-anywhere">{i.nombre}{i.cantidad > 1 && <span className="num text-ink-3"> × {i.cantidad}</span>}</span>
                <span className="num shrink-0">{money(i.importe, p.moneda, 2)}</span>
              </div>
              <CategoryPicker size="sm" value={i.categoria_id} aria-label={`Categoría de ${i.nombre}`} placeholder="Sin categoría"
                onChange={c => hacer({ run: () => ponerCategoria([i.id], c), texto: c ? `Ahora en ${nombre(c) || 'su nueva categoría'}` : 'Quedó sin categoría', deshacer: () => ponerCategoria([i.id], i.categoria_id) })} />
            </li>
          ))}
        </ul>
      </Section>

      {!p.cancelado && (
        <Section title="Cargo del banco">
          {p.cargos.length > 0 && (
            <ul className="border-t border-rule">
              {p.cargos.map(c => <Cargo key={c.id} c={c}><Button size="sm" variant="ghost" disabled={haciendo} onClick={() => cambiar({ cargos: actuales.filter(x => x !== c.id) }, 'Cargo separado del pedido')}>Quitar</Button></Cargo>)}
            </ul>
          )}
          {p.cargos.length > 0 && Math.abs(falta) >= 0.01 && <p className="mt-2 text-sm text-warn">{falta > 0 ? `Faltan ${money(falta, p.moneda, 2)} por cobrar. Amazon cobra cada envío aparte.` : `Se cobró ${money(-falta, p.moneda, 2)} más que el total del pedido.`}</p>}
          {!p.cargos.length && (
            <p className="mb-3 text-ink-2">
              {p.cuenta ? 'Este pedido cuenta como gasto, pero no se sabe qué cargo lo pagó. Si el cargo también cuenta, está sumando doble.' : 'Mientras no tenga su cargo, este pedido no suma en tus gastos.'}{' '}
              <button type="button" className="link" disabled={haciendo} onClick={() => cambiar({ cargos: [], contar: !p.cuenta }, p.cuenta ? 'El pedido ya no suma' : 'El pedido suma como gasto')}>{p.cuenta ? 'Dejar de sumarlo' : 'Lo pagué por fuera: sumarlo'}</button>
            </p>
          )}
          {(!p.cargos.length || falta >= 0.01) && (
            <Async query={candidatos} rows={2}>
              {filas => (filas.length ? (
                <ul className="mt-3 border-t border-rule">
                  {filas.map(c => <Cargo key={c.id} c={c}><Button size="sm" disabled={haciendo} onClick={() => cambiar({ cargos: [...actuales, c.id] }, 'Pedido unido a su cargo')}>Es este</Button></Cargo>)}
                </ul>
              ) : <p className="mt-3 text-ink-3">No hay cargos de Amazon sin pedido en esas fechas.</p>)}
            </Async>
          )}
        </Section>
      )}

      <a href={`https://www.amazon.com/gp/your-account/order-details?orderID=${encodeURIComponent(p.numero)}`} target="_blank" rel="noreferrer" className="link inline-flex items-center gap-1.5">Ver el pedido en Amazon<ExternalLink className="size-4" aria-hidden /></a>
    </div>
  )
}

function Cargo({ c, children }) {
  return (
    <li className="flex items-center gap-3 border-b border-rule py-2.5">
      <div className="min-w-0 flex-1">
        <p className="wrap-anywhere">{c.concepto}</p>
        <p className="text-sm text-ink-2"><span className="num">{fecha(c.fecha)}</span> · {c.cuenta}</p>
      </div>
      <Amount value={c.monto} currency={c.moneda} />
      {children}
    </li>
  )
}
