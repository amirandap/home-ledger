import { useState } from 'react'
import { ArrowRight, Link2, Unlink } from 'lucide-react'
import DataTable from '@/components/DataTable'
import TransactionEditor from '@/components/TransactionEditor'
import { COLUMNAS_MOVIMIENTO } from '@/components/TransactionsTable'
import Button from '@/components/ui/Button'
import { Async, Empty } from '@/components/ui/Feedback'
import { Select } from '@/components/ui/Field'
import { Menu } from '@/components/ui/Menu'
import { Section } from '@/components/ui/Page'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import { api } from '@/lib/api'
import { fecha, mesHoy, money, numero, plural, sumarMeses } from '@/lib/format'
import { useApi } from '@/lib/queries'
import { useReversible } from '@/lib/useReversible'
import { Barra } from './BarraLote'

const MESES = [[3, 'Últimos 3 meses'], [6, 'Últimos 6 meses'], [12, 'Último año'], [36, 'Últimos 3 años']]
const MESES_DEF = 6

/** Las dos puntas del dinero que pasa de una cuenta propia a otra. Unidas no cuentan como ingreso ni como gasto. */
export default function Transferencias() {
  const { get, patch } = useUrlFilters()
  const { hacer, haciendo } = useReversible()
  const [editando, setEditando] = useState(null)
  const [sueltos, setSueltos] = useState(new Set())
  const meses = MESES.find(([n]) => n === Number(get('meses')))?.[0] || MESES_DEF
  const q = useApi('/transferencias', { desde: sumarMeses(mesHoy(), 1 - meses) })

  const unir = pares => hacer({
    run: () => api('/transferencias', { body: { pares: pares.map(p => ({ origen_id: p.origen.id, destino_id: p.destino.id })) } }),
    texto: r => plural(r.unidas.length, 'par unido', 'pares unidos'),
    deshacer: async r => {
      for (const id of r.unidas) await api(`/transferencias/${id}`, { method: 'DELETE' })
      for (const grupo of r.antes) await api('/movimientos', { method: 'PUT', body: grupo })
    },
    luego: () => setSueltos(new Set()),
  })
  const descartar = p => {
    const poner = visto => api('/revision', { method: 'PUT', body: { claves: [p.clave], visto } })
    hacer({ run: () => poner(true), texto: 'No se volverá a sugerir', deshacer: () => poner(false) })
  }
  const separar = p => hacer({ run: () => api(`/transferencias/${p.id}`, { method: 'DELETE' }), texto: 'Par separado', deshacer: () => api('/transferencias', { body: { pares: [{ origen_id: p.origen.id, destino_id: p.destino.id }] } }) })

  const periodo = <Select aria-label="Período" value={meses} onChange={e => { setSueltos(new Set()); patch({ meses: Number(e.target.value) === MESES_DEF ? null : e.target.value }) }} options={MESES.map(([value, label]) => ({ value, label }))} />

  return (
    <Async query={q} rows={10}>
      {d => {
        const iguales = d.sugeridas.filter(p => p.diferencia === 0)
        const elegidos = d.sin_pareja.filter(m => sueltos.has(m.id))
        const [origen] = elegidos.filter(m => m.monto < 0)
        const [destino] = elegidos.filter(m => m.monto > 0)
        const forman = elegidos.length === 2 && origen && destino
        return (
          <div className="flex flex-col gap-10">
            <div className="flex flex-wrap items-center gap-3">
              <span className="w-48">{periodo}</span>
              {iguales.length > 1 && <Button variant="primary" icon={Link2} className="ml-auto" loading={haciendo} onClick={() => unir(iguales)}>Unir los {numero(iguales.length)} con igual monto</Button>}
            </div>
            {d.sugeridas.length > 0 && (
              <Section title={plural(d.sugeridas.length, 'par por unir', 'pares por unir')}>
                <ul>
                  {d.sugeridas.map(p => (
                    <li key={p.clave} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-t border-rule py-3 first:border-t-0">
                      <div className="grid min-w-0 gap-x-3 gap-y-1 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-center">
                        <Punta m={p.origen} onOpen={setEditando} />
                        <ArrowRight className="size-4 text-ink-3 max-md:hidden" aria-label="pasa a" />
                        <Punta m={p.destino} onOpen={setEditando} />
                        {p.diferencia !== 0 && <p className="text-sm text-warn md:col-span-3">Diferencia de {money(Math.abs(p.diferencia), p.origen.moneda, 2)}</p>}
                      </div>
                      <span className="flex items-center gap-1">
                        <Button size="sm" disabled={haciendo} onClick={() => unir([p])}>Unir</Button>
                        <Menu items={[{ label: 'No son pareja', icon: Unlink, onSelect: () => descartar(p) }]} />
                      </span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            <Section title={d.sin_pareja.length ? `${numero(d.sin_pareja.length)} sin pareja` : 'Sin pareja'}>
              {d.sin_pareja.length
                ? <DataTable label="Transferencias sin pareja" data={d.sin_pareja} columns={COLUMNAS_MOVIMIENTO} pageSize={20} onRowClick={m => setEditando(m.id)} selectable selected={sueltos} onSelect={setSueltos} />
                : <Empty title="Todas las transferencias tienen sus dos lados" />}
            </Section>
            {d.unidas.length > 0 && <Section title={plural(d.unidas.length, 'par unido', 'pares unidos')}><Unidas pares={d.unidas} onSeparar={separar} onOpen={setEditando} /></Section>}
            {elegidos.length > 0 && (
              <Barra n={elegidos.length} onClear={() => setSueltos(new Set())}>
                {forman ? <Button variant="primary" icon={Link2} loading={haciendo} onClick={() => unir([{ origen, destino }])}>Unir estos dos</Button> : <span className="text-sm text-ink-2">Elige una salida y una entrada para unirlas.</span>}
              </Barra>
            )}
            {editando !== null && <TransactionEditor transactionId={editando} onClose={() => setEditando(null)} />}
          </div>
        )
      }}
    </Async>
  )
}

function Punta({ m, onOpen }) {
  return (
    <button type="button" onClick={() => onOpen(m.id)} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 rounded-sm text-left hover:bg-sunken">
      <span className="truncate font-medium">{m.cuenta}</span>
      <span className="num text-right">{money(m.monto, m.moneda, 2)}</span>
      <span className="truncate text-sm text-ink-3">{m.concepto}</span>
      <span className="num text-right text-sm text-ink-3">{fecha(m.fecha)}</span>
    </button>
  )
}

const COLUMNAS_UNIDAS = [
  { id: 'fecha', header: 'Fecha', accessorFn: p => p.origen.fecha, cell: c => <span className="num">{fecha(c.getValue())}</span> },
  { id: 'origen', header: 'Sale de', accessorFn: p => p.origen.cuenta, meta: { mobile: 'title' } },
  { id: 'destino', header: 'Entra en', accessorFn: p => p.destino.cuenta, cell: c => <><span className="fila-tabla:hidden">a </span>{c.getValue()}</> },
  { id: 'tipo', header: 'Tipo', accessorFn: p => (p.tipo === 'pago-tarjeta' ? 'Pago de tarjeta' : 'Entre cuentas') },
  { id: 'monto', header: 'Monto', accessorFn: p => p.destino.monto, meta: { align: 'right', mobile: 'value', width: 'w-full' }, cell: c => <span className="num">{money(c.getValue(), c.row.original.destino.moneda, 2)}</span> },
]

function Unidas({ pares, onSeparar, onOpen }) {
  const columnas = [...COLUMNAS_UNIDAS, { id: 'acciones', header: '', enableSorting: false, accessorFn: () => ' ', meta: { mobile: 'value' }, cell: c => <Menu items={[{ label: 'Separar', icon: Unlink, onSelect: () => onSeparar(c.row.original) }]} /> }]
  return <DataTable label="Transferencias unidas" data={pares} columns={columnas} pageSize={10} onRowClick={p => onOpen(p.origen.id)} />
}
