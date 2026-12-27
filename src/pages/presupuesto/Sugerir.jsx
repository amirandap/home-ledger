import { useState } from 'react'
import { api } from '@/lib/api'
import { mesLargo, money, plural } from '@/lib/format'
import { useAction } from '@/lib/queries'
import Button from '@/components/ui/Button'
import { Sheet } from '@/components/ui/Dialog'
import { Checkbox } from '@/components/ui/Field'

/**
 * Montos sugeridos desde el promedio de los últimos meses. Vienen marcados solo los
 * que no tienen presupuesto: lo que ya se decidió no se pisa sin querer.
 */
export default function Sugerir({ d, soloMes, onClose }) {
  const lista = [...d.sin_presupuesto, ...d.rubros].filter(r => r.rubro_id && r.sugerido && r.sugerido !== r.presupuesto).sort((a, b) => b.sugerido - a.sugerido)
  const [marcados, setMarcados] = useState(() => new Set(lista.filter(r => !r.presupuesto).map(r => r.rubro_id)))
  const elegidos = lista.filter(r => marcados.has(r.rubro_id))
  const alternar = id => setMarcados(s => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n })
  const aplicar = useAction(() => api('/presupuesto', { method: 'PUT', body: { mes: d.mes, solo_mes: soloMes, montos: elegidos.map(r => ({ rubro_id: r.rubro_id, monto: r.sugerido })) } }), { ok: r => `${plural(r.guardados, 'monto guardado', 'montos guardados')}`, onSuccess: onClose })
  return (
    <Sheet open onClose={onClose} title="Montos sugeridos" description={`Lo que gastaste en promedio en ${d.meses_base === 1 ? 'el último mes cerrado' : `los ${d.meses_base} meses anteriores`}, redondeado. Se aplican a ${soloMes ? `${mesLargo(d.mes, true)} solamente` : 'todos los meses'}.`}
      footer={<><span className="mr-auto text-ink-2">Suman <b className="num font-semibold text-ink">{money(elegidos.reduce((a, r) => a + r.sugerido, 0))}</b></span><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!elegidos.length} loading={aplicar.isPending} onClick={() => aplicar.mutate()}>Aplicar {elegidos.length}</Button></>}>
      <ul>
        {lista.map(r => (
          <li key={r.rubro_id} className="flex items-start justify-between gap-4 border-b border-rule py-2.5">
            <Checkbox checked={marcados.has(r.rubro_id)} onChange={() => alternar(r.rubro_id)} label={r.nombre} hint={r.presupuesto ? `Ahora ${money(r.presupuesto)}` : `Promedio ${money(r.habitual)}`} />
            <span className="num font-medium">{money(r.sugerido)}</span>
          </li>
        ))}
      </ul>
    </Sheet>
  )
}
