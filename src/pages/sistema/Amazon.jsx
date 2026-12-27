import { useMemo, useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import CategoryPicker from '@/components/CategoryPicker'
import DataTable from '@/components/DataTable'
import TransactionEditor from '@/components/TransactionEditor'
import { COLUMNAS_MOVIMIENTO } from '@/components/TransactionsTable'
import Button from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Async, Empty } from '@/components/ui/Feedback'
import { Select } from '@/components/ui/Field'
import { UrlTabs, useTab } from '@/components/ui/Page'
import Status from '@/components/ui/Status'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import { api } from '@/lib/api'
import { fecha, money, numero, plural } from '@/lib/format'
import { useAction, useApi, useCategories } from '@/lib/queries'
import AmazonPedido, { articulosPorCategoria, fijarCargos, ponerCategoria } from './AmazonPedido'
import { useReversible } from '@/lib/useReversible'

const VACIOS = {
  emparejar: ['Todos los pedidos tienen su cargo', 'Los que subas nuevos aparecen aquí hasta que se unan con lo que cobró el banco.'],
  categoria: ['Todo lo comprado tiene categoría', null],
  todos: ['Ningún pedido en ese año', null],
}

export default function Amazon() {
  const { get, patch } = useUrlFilters()
  const anio = get('anio')
  // La vista de cargos usa otra consulta, pero necesita los contadores de esta.
  const pedidos = useApi('/amazon', { vista: ['categoria', 'todos'].includes(get('vista')) ? get('vista') : 'emparejar', anio }, { placeholderData: previo => previo })
  const r = pedidos.data?.resumen
  const vistas = [
    { key: 'emparejar', label: 'Sin cargo', n: r?.por_emparejar },
    { key: 'categoria', label: 'Sin categoría', n: r?.sin_categoria },
    { key: 'todos', label: 'Todos' },
    { key: 'cargos', label: 'Cargos sin pedido', n: r?.cargos },
  ]
  const vista = useTab(vistas, 'vista')
  const [abierto, setAbierto] = useState(null)

  return (
    <Async query={pedidos} rows={8}>
      {d => (!r.pedidos ? <SinPedidos /> : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <p className="min-w-0 flex-1 basis-72 text-ink-2">{plural(r.pedidos, 'pedido', 'pedidos')} con {plural(r.articulos, 'artículo', 'artículos')}, {Object.entries(r.sumas).map(([m, v]) => money(v, m)).join(' + ')} en total.</p>
            <div className="flex flex-wrap gap-2"><Importar /><Emparejar primary={r.por_emparejar > 0 && r.cargos > 0} /></div>
          </div>
          <UrlTabs items={vistas} param="vista" keep={['tab', 'anio']} label="Pedidos de Amazon" />
          {vista === 'cargos' ? <CargosSinPedido ocultos={r.cargos_ocultos} /> : (
            <Pedidos key={vista} vista={vista} pedidos={d.rows} abrir={p => setAbierto(p.id)} toolbar={r.anios.length > 1 && (
              <Select aria-label="Año" className="w-32" value={anio || ''} onChange={e => patch({ anio: e.target.value || null }, { replace: true })} options={[{ value: '', label: 'Todos los años' }, ...r.anios.map(a => ({ value: a, label: a }))]} />
            )} />
          )}
          {abierto && <AmazonPedido id={abierto} onClose={() => setAbierto(null)} />}
        </>
      ))}
    </Async>
  )
}

function SinPedidos() {
  return (
    <Empty title="Todavía no hay pedidos" action={<Importar primary />}>
      El banco solo dice "Amazon"; con tu historial se sabe qué compraste. Pídelo en Amazon, en Tu cuenta, Solicitar tus datos, Tus pedidos. Llega un archivo comprimido: sube el que se llama Retail.OrderHistory.1.csv.
    </Empty>
  )
}

function Importar({ primary }) {
  const entrada = useRef(null)
  const subir = useAction(archivo => { const f = new FormData(); f.append('archivo', archivo); return api('/amazon/importar', { body: f }) }, {
    ok: r => (r.articulos ? `${plural(r.pedidos, 'pedido nuevo', 'pedidos nuevos')} y ${plural(r.articulos, 'artículo', 'artículos')}` : 'Ese archivo no trae nada nuevo') + (r.omitidos ? `. Se saltaron ${plural(r.omitidos, 'fila', 'filas')} sin importe o sin fecha` : ''),
  })
  return (
    <>
      <Button icon={Upload} variant={primary ? 'primary' : 'secondary'} loading={subir.isPending} onClick={() => entrada.current.click()}>Subir historial</Button>
      <input ref={entrada} type="file" accept=".csv,text/csv" className="hidden" aria-label="Historial de pedidos de Amazon" onChange={e => { if (e.target.files[0]) subir.mutate(e.target.files[0]); e.target.value = '' }} />
    </>
  )
}

// ── Pedidos ─────────────────────────────────────────────────────────────────

/** Cómo está un pedido frente al banco. */
function EstadoPedido({ p }) {
  const [tono, texto] = p.cancelado ? ['idle', 'Cancelado'] : p.cargos.length ? ['good', 'Con su cargo'] : p.cuenta ? ['warn', 'Suma sin cargo'] : ['wait', 'Sin cargo']
  return <Status tone={tono} className="align-middle">{texto}</Status>
}

const COLUMNAS_PEDIDO = [
  { id: 'fecha', header: 'Fecha', accessorKey: 'fecha', cell: c => <span className="num">{fecha(c.getValue())}</span> },
  { id: 'articulos', header: 'Qué se compró', accessorKey: 'titulo', meta: { mobile: 'title', wrap: true, width: 'w-full min-w-64' }, cell: c => <span className="line-clamp-2">{c.getValue()}</span> },
  { id: 'categoria', header: 'Categoría', accessorKey: 'categoria', cell: c => c.getValue() || <span className="text-ink-3">Sin categoría</span> },
  { id: 'estado', header: 'En el banco', enableSorting: false, accessorFn: p => (p.cargos.length ? 'Con su cargo' : 'Sin cargo'), cell: c => <EstadoPedido p={c.row.original} /> },
  { id: 'total', header: 'Total', accessorKey: 'total', meta: { align: 'right', mobile: 'value' }, cell: c => <span className="num">{money(c.getValue(), c.row.original.moneda, 2)}</span> },
]
const categoriaDe = (p, nombre) => {
  const ids = [...new Set(p.articulos.map(i => i.categoria_id))]
  return p.sin_categoria ? null : ids.length > 1 ? `${ids.length} categorías` : nombre(ids[0])
}

function Pedidos({ vista, pedidos, abrir, toolbar }) {
  const { nombre } = useCategories()
  const { hacer, haciendo } = useReversible()
  const [elegidos, setElegidos] = useState(new Set())
  const filas = useMemo(() => pedidos.map(p => ({ ...p, titulo: p.articulos.map(i => i.nombre).join(', ') || `Pedido ${p.numero}`, categoria: categoriaDe(p, nombre) })), [pedidos, nombre])
  const marcados = filas.filter(p => elegidos.has(p.id))
  const [vacio, sigue] = VACIOS[vista]
  // Lo que la pestaña ya dice no se repite en cada fila.
  const columnas = COLUMNAS_PEDIDO.filter(c => !(c.id === 'categoria' && vista === 'categoria') && !(c.id === 'estado' && vista === 'emparejar' && !pedidos.some(p => p.cuenta)))
  const categorizar = categoriaId => {
    const antes = articulosPorCategoria(marcados)
    hacer({ run: () => ponerCategoria(marcados.flatMap(p => p.articulos.map(i => i.id)), categoriaId), texto: r => `${plural(r.cambiados, 'artículo', 'artículos')} en ${nombre(categoriaId) || 'su nueva categoría'}`, deshacer: () => Promise.all(antes.map(([c, ids]) => ponerCategoria(ids, c))), luego: () => setElegidos(new Set()) })
  }
  return (
    <DataTable label="Pedidos de Amazon" data={filas} columns={columnas} searchable searchPlaceholder="Buscar un artículo" onRowClick={abrir} selectable selected={elegidos} onSelect={setElegidos} empty={<Empty title={vacio}>{sigue}</Empty>}
      toolbar={<>
        {toolbar}
        {marcados.length > 0 && <span className="flex min-w-0 flex-1 items-center gap-3"><span className="whitespace-nowrap text-ink-2">{plural(marcados.length, 'pedido', 'pedidos')}</span><CategoryPicker value={null} disabled={haciendo} placeholder="Poner categoría" aria-label="Categoría para los pedidos elegidos" className="min-w-0 max-w-64 flex-1" onChange={c => c && categorizar(c)} /></span>}
      </>} />
  )
}

// ── Cargos del banco que no son de ningún pedido ────────────────────────────

const COLUMNAS_CARGO = COLUMNAS_MOVIMIENTO.map(c => (c.id !== 'tipo' ? c : { ...c, cell: x => (x.row.original.oculto ? <span className="text-warn">No cuenta</span> : 'Gasto') }))

function CargosSinPedido({ ocultos }) {
  const q = useApi('/amazon/cargos')
  const { hacer, haciendo } = useReversible()
  const [elegidos, setElegidos] = useState(new Set())
  const [editando, setEditando] = useState(null)
  const filas = q.data || []
  const marcados = filas.filter(m => elegidos.has(m.id))
  const mandar = (ids, contar) => api('/amazon/cargos', { method: 'PUT', body: { ids, contar } })
  const cambiar = contar => {
    const ids = marcados.filter(m => m.oculto === contar).map(m => m.id)
    hacer({ run: () => mandar(ids, contar), texto: r => `${plural(r.cambiados, 'cargo', 'cargos')} ${contar ? (r.cambiados === 1 ? 'vuelve a contar' : 'vuelven a contar') : r.cambiados === 1 ? 'deja de contar' : 'dejan de contar'} como gasto`, deshacer: () => mandar(ids, !contar), luego: () => setElegidos(new Set()) })
  }
  return (
    <Async query={q} rows={8}>
      {() => (
        <>
          {ocultos > 0 && <p className="mb-3 text-warn">{plural(ocultos, 'cargo no cuenta', 'cargos no cuentan')} como gasto y ningún pedido lo reemplaza: ese dinero no aparece en tus totales.</p>}
          <DataTable label="Cargos de Amazon sin pedido" data={filas} columns={COLUMNAS_CARGO} searchable searchPlaceholder="Buscar un cargo" onRowClick={m => setEditando(m.id)} selectable selected={elegidos} onSelect={setElegidos}
            empty={<Empty title="Todos los cargos de Amazon tienen su pedido" />}
            toolbar={marcados.length > 0 && (
              <>
                {marcados.some(m => m.oculto) && <Button loading={haciendo} onClick={() => cambiar(true)}>Que cuenten como gasto</Button>}
                {marcados.some(m => !m.oculto) && <Button loading={haciendo} onClick={() => cambiar(false)}>Que no cuenten</Button>}
              </>
            )} />
          {editando && <TransactionEditor transactionId={editando} onClose={() => setEditando(null)} />}
        </>
      )}
    </Async>
  )
}

// ── Emparejar en bloque ─────────────────────────────────────────────────────

function Emparejar({ primary }) {
  const [s, setS] = useState(null)
  const { hacer, haciendo } = useReversible()
  const buscar = useAction(() => api('/amazon/sugerencias'), { onSuccess: setS })
  const n = s?.pares.length
  const aplicar = () => hacer({
    run: () => fijarCargos(s.pares.map(p => ({ id: p.id, cargos: p.cargos.map(c => c.id) }))), texto: `${plural(n, 'pedido unido', 'pedidos unidos')} a su cargo`,
    deshacer: () => fijarCargos(s.pares.map(p => ({ id: p.id, cargos: [], contar: p.cuenta }))), luego: () => setS(null),
  })
  return (
    <>
      <Button variant={primary ? 'primary' : 'secondary'} loading={buscar.isPending} onClick={() => buscar.mutate()}>Buscar sus cargos</Button>
      <Dialog wide open={!!s} onClose={() => setS(null)} title={n ? `${plural(n, 'pedido coincide', 'pedidos coinciden')} con lo que cobró el banco` : 'Ningún pedido coincide con un cargo'}
        description={n ? 'Al unirlos, cada artículo cuenta como gasto en su categoría y el cargo deja de contar aparte.' : 'Se buscan cargos de Amazon por el mismo monto y en fechas cercanas. Sube el estado de cuenta de esos meses, o abre un pedido y elige su cargo.'}
        footer={n ? <><Button onClick={() => setS(null)}>Cancelar</Button><Button variant="primary" loading={haciendo} onClick={aplicar}>Unir {numero(n)}</Button></> : <Button onClick={() => setS(null)}>Cerrar</Button>}>
        {n > 0 && (
          <>
            {s.sin_cargo > 0 && <p className="mb-3 text-ink-2">{s.sin_cargo === 1 ? 'Otro pedido no tiene' : `Otros ${numero(s.sin_cargo)} pedidos no tienen`} un cargo que coincida.</p>}
            <ul className="border-t border-rule">
              {s.pares.map(p => (
                <li key={p.id} className="flex items-baseline justify-between gap-4 border-b border-rule py-2.5">
                  <div className="min-w-0">
                    <p className="line-clamp-2 wrap-anywhere">{p.articulos.join(', ')}</p>
                    <p className="text-sm text-ink-2">Pedido el <span className="num">{fecha(p.fecha)}</span>, cobrado {p.cargos.map(c => `el ${fecha(c.fecha)} en ${c.cuenta}`).join(' y ')}</p>
                  </div>
                  <span className="num shrink-0">{money(p.total, p.moneda, 2)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Dialog>
    </>
  )
}
