import { useState } from 'react'
import { MailQuestion } from 'lucide-react'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import { fecha, money, numero, plural, TIPOS } from '@/lib/format'
import { useApi } from '@/lib/queries'
import { Amount } from './ui/Amount'
import { Async, Empty } from './ui/Feedback'
import { Hint } from './ui/Menu'
import DataTable from './DataTable'
import TransactionEditor from './TransactionEditor'

const Vacio = ({ children }) => <span className="text-ink-3">{children}</span>

/**
 * Columnas de cualquier tabla de movimientos, en este orden:
 * Categoría, Sub Cat., Fecha, Concepto, Banco, Tipo, Monto.
 */
export const COLUMNAS_MOVIMIENTO = [
  { id: 'categoria', header: 'Categoría', accessorKey: 'categoria', meta: { filter: 'select' }, cell: c => (c.getValue() ? <span className="inline-flex items-center gap-2"><span className="size-2 shrink-0 rounded-full" style={{ background: c.row.original.color || 'var(--series-rest)' }} aria-hidden />{c.getValue()}</span> : <Vacio>Sin categoría</Vacio>) },
  { id: 'sub_categoria', header: 'Sub Cat.', accessorKey: 'sub_categoria', meta: { filter: 'select' }, cell: c => c.getValue() || <Vacio>—</Vacio> },
  { id: 'fecha', header: 'Fecha', accessorKey: 'fecha', cell: c => <span className="num">{fecha(c.getValue())}</span> },
  {
    id: 'concepto', header: 'Concepto', accessorKey: 'concepto', meta: { mobile: 'title', wrap: true, width: 'w-full min-w-52' }, cell: c => (
      <span className="inline-flex flex-wrap items-center gap-x-2 wrap-anywhere">
        {c.getValue()}
        {c.row.original.es_aviso && <Hint text="Aviso del banco, sin confirmar por el estado de cuenta"><span className="inline-flex items-center gap-1 text-sm text-warn"><MailQuestion className="size-4" aria-hidden />Por confirmar</span></Hint>}
      </span>
    ),
  },
  { id: 'cuenta', header: 'Banco', accessorKey: 'cuenta', meta: { filter: 'select' }, cell: c => <Hint text={c.row.original.terminal !== c.getValue() ? c.row.original.terminal : null}><span>{c.getValue()}</span></Hint> },
  { id: 'tipo', header: 'Tipo', accessorKey: 'tipo', meta: { filter: 'select' }, cell: c => TIPOS[c.getValue()] || <span className="text-warn">Sin tipo</span> },
  { id: 'monto', header: 'Monto', accessorKey: 'monto', meta: { align: 'right', mobile: 'value' }, cell: c => <Amount value={c.getValue()} currency={c.row.original.moneda} /> },
]

/**
 * Tabla de movimientos conectada al servidor: pide `filters` a /api/movimientos,
 * guarda orden y página en la URL y abre el editor al tocar una fila.
 *
 *   filters     los de lib/movimientos.js
 *   selectable  con selected / onSelect para acciones en lote
 *   summary     false para ocultar la línea de totales
 */
export default function TransactionsTable({ filters, selectable, selected, onSelect, summary = true, limit = 50, empty }) {
  const { get, patch } = useUrlFilters()
  const [editando, setEditando] = useState(null)
  const orden = get('orden', 'fecha')
  const dir = get('dir', 'desc')
  const offset = Number(get('desde_fila', 0)) || 0
  const q = useApi('/movimientos', { ...filters, orden, dir, limit, offset }, { placeholderData: previo => previo })

  return (
    <>
      <Async query={q} rows={8}>
        {d => (
          <div className={q.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            {summary && d.total > 0 && <Resumen total={d.total} t={d.totales} />}
            <DataTable label="Movimientos" data={d.rows} columns={COLUMNAS_MOVIMIENTO} onRowClick={r => setEditando(r.id)} selectable={selectable} selected={selected} onSelect={onSelect}
              empty={empty || <Empty title="Ningún movimiento coincide">Prueba con menos filtros o con otro período.</Empty>}
              manual={{
                sort: { id: orden, desc: dir === 'desc' }, sortable: ['fecha', 'concepto', 'cuenta', 'monto'], total: d.total, offset: d.offset, limit: d.limit,
                onSort: s => patch({ orden: s.id === 'fecha' && s.desc ? null : s.id, dir: s.desc ? null : 'asc', desde_fila: null }, { replace: true }),
                onPage: (o, x) => { patch({ desde_fila: o || null }, x); window.scrollTo({ top: 0 }) },
              }} />
          </div>
        )}
      </Async>
      {editando !== null && <TransactionEditor transactionId={editando} onClose={() => setEditando(null)} />}
    </>
  )
}

/** Totales de lo filtrado. Las transferencias van aparte: mover dinero entre cuentas no es gastar ni ganar. */
function Resumen({ total, t }) {
  const soloTransferencias = t.transferencias.n === total
  const { entra, sale } = soloTransferencias ? t.transferencias : t
  return (
    <p className="mb-2 flex flex-wrap gap-x-5 gap-y-1 text-ink-2">
      <span>{plural(total, 'movimiento', 'movimientos')}</span>
      {entra > 0 && <span>Entra <b className="num font-semibold text-good">{money(entra)}</b></span>}
      {sale > 0 && <span>Sale <b className="num font-semibold text-ink">{money(sale)}</b></span>}
      {entra > 0 && sale > 0 && <span>Neto <b className="num font-semibold text-ink">{money(entra - sale)}</b></span>}
      {!soloTransferencias && t.transferencias.n > 0 && <span className="text-ink-3">sin contar {plural(t.transferencias.n, 'transferencia', 'transferencias')}</span>}
      {t.en_usd > 0 && <span className="text-ink-3">{numero(t.en_usd)} en US$, a la tasa de su mes</span>}
    </p>
  )
}
