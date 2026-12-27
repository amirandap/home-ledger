import { useEffect, useMemo, useState } from 'react'
import { getCoreRowModel, getFilteredRowModel, getPaginationRowModel, getSortedRowModel, useReactTable } from '@tanstack/react-table'
import { ArrowDown, ArrowUp, Search } from 'lucide-react'
import { cn } from '@/lib/cn'
import { numero } from '@/lib/format'
import Button from './ui/Button'
import { Input, Select } from './ui/Field'

const plano = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
// Ancho desde el que caben las columnas; Tailwind necesita las clases completas.
const CORTES = [
  [7, '@min-[60rem]:hidden', '@min-[60rem]:block'],
  [5, '@min-[46rem]:hidden', '@min-[46rem]:block'],
  [0, '@min-[34rem]:hidden', '@min-[34rem]:block'],
]
const contiene = (fila, col, valor) => plano(fila.getValue(col)).includes(plano(valor))

/**
 * `cell` se llama como función, no como componente (lo que hace `flexRender`): las columnas se definen
 * al dibujar, y un componente nuevo en cada dibujo destruye y recrea la celda, con su foco y sus menús abiertos.
 * Por eso una `cell` no puede usar hooks: si los necesita, que devuelva un componente.
 */
const dibujar = (def, ctx) => (typeof def === 'function' ? def(ctx) : def)

/**
 * La única tabla de la app.
 *
 *   columns   formato de TanStack. Extras en `meta`:
 *               align: 'right'      alinea a la derecha
 *               filter: 'select'    filtro con los valores presentes en la columna
 *               width: 'w-28'       clase de ancho
 *               wrap: true          permite varias líneas
 *               mobile: 'title' | 'value' | 'sub' | 'hide'   dónde va la celda en el
 *                                   teléfono (por defecto 'sub')
 *   selectable          columna de casillas; selected (Set de ids) y onSelect
 *   manual              orden y página los resuelve el servidor:
 *                       { sort: {id, desc}, onSort, total, offset, limit, onPage }
 * La tabla pasa a tarjetas cuando no cabe en su contenedor (no en la ventana). Una
 * celda se adapta con `fila-tarjeta:` y `fila-tabla:`, no con `md:`.
 *   searchable, columnFilters, pageSize, onRowClick, rowClass, getRowId, empty
 */
export default function DataTable({
  data, columns, searchable = false, searchPlaceholder = 'Buscar', columnFilters = false, pageSize = 50, onRowClick, rowClass, getRowId = r => String(r.id),
  selectable = false, selected, onSelect, manual, empty = 'No hay nada que mostrar', initialSort = [], toolbar, label,
}) {
  const [sorting, setSorting] = useState(initialSort)
  const [filtros, setFiltros] = useState([])
  const [texto, setTexto] = useState('')
  const [pagina, setPagina] = useState({ pageIndex: 0, pageSize })

  const alPrincipio = poner => x => { poner(x); setPagina(p => ({ ...p, pageIndex: 0 })) }
  const cols = useMemo(() => columns.map(c => ({ filterFn: c.meta?.filter === 'select' ? 'equalsString' : contiene, sortDescFirst: false, ...c })), [columns])
  const tabla = useReactTable({
    data, columns: cols, getRowId,
    state: { sorting: manual ? [{ id: manual.sort.id, desc: manual.sort.desc }] : sorting, columnFilters: filtros, globalFilter: texto, pagination: manual ? { pageIndex: 0, pageSize: Math.max(data.length, 1) } : pagina },
    autoResetPageIndex: false, // guardar una fila de la página 3 no puede devolver a la 1
    onSortingChange: manual ? undefined : alPrincipio(setSorting), onColumnFiltersChange: alPrincipio(setFiltros), onGlobalFilterChange: setTexto, onPaginationChange: setPagina,
    globalFilterFn: contiene, manualSorting: !!manual, enableSortingRemoval: false,
    getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(), getFilteredRowModel: getFilteredRowModel(), getPaginationRowModel: getPaginationRowModel(),
  })
  const filas = tabla.getRowModel().rows
  const nTotal = manual ? manual.total : tabla.getFilteredRowModel().rows.length
  const desde = manual ? manual.offset : pagina.pageIndex * pagina.pageSize
  const porPagina = manual ? manual.limit : pagina.pageSize
  const mover = d => (manual ? manual.onPage(Math.max(0, manual.offset + d * manual.limit)) : setPagina(p => ({ ...p, pageIndex: Math.max(0, p.pageIndex + d) })))

  // Si la última página se quedó sin filas (se borraron o ya no cumplen el filtro), vuelve a la última que tiene.
  const sobra = !filas.length && desde > 0
  useEffect(() => {
    if (!sobra) return
    const ultima = Math.max(0, Math.ceil(nTotal / porPagina) - 1)
    if (manual) manual.onPage(ultima * porPagina, { replace: true })
    else setPagina(p => ({ ...p, pageIndex: ultima }))
  }, [sobra, nTotal]) // eslint-disable-line react-hooks/exhaustive-deps

  const idsVisibles = filas.map(f => f.original.id)
  const todos = selectable && idsVisibles.length > 0 && idsVisibles.every(i => selected.has(i))
  const alternar = (ids, poner) => { const s = new Set(selected); for (const i of ids) (poner ? s.add(i) : s.delete(i)); onSelect(s) }
  const celdas = (fila, lugar) => fila.getVisibleCells().filter(c => (c.column.columnDef.meta?.mobile || 'sub') === lugar)
  const pintar = c => dibujar(c.column.columnDef.cell, c.getContext())
  const conEncabezado = filas.length > 0 || filtros.length > 0
  const [, enTarjetas, enTabla] = CORTES.find(([n]) => columns.length + (selectable ? 1 : 0) >= n)
  const titulo = columns.find(c => c.meta?.mobile === 'title') || columns[0]
  const abrir = fila => onRowClick && (e => { if (!e.target.closest('a,button,input,label,select')) onRowClick(fila.original) })
  // El clic en la fila es para el ratón; con teclado o lector de pantalla se abre con este botón.
  const abridor = f => onRowClick && <button type="button" className="sr-only" onClick={() => onRowClick(f.original)}>Abrir {String((titulo.accessorKey ? f.original[titulo.accessorKey] : titulo.accessorFn?.(f.original, f.index)) ?? '')}</button>

  return (
    <div className="@container min-w-0">
      {(searchable || toolbar) && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {searchable && (
            <span className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
              <Input type="search" aria-label={searchPlaceholder} placeholder={searchPlaceholder} value={texto} onChange={e => alPrincipio(setTexto)(e.target.value)} className="pl-9" />
            </span>
          )}
          {toolbar}
        </div>
      )}

      {/* Angosto: cada fila en dos líneas, sin desplazamiento lateral */}
      <ul data-fila="tarjeta" className={cn(filas.length > 0 && 'border-t border-rule', enTarjetas)}>
        {filas.map(f => (
          <li key={f.id} className={cn('relative flex gap-3 border-b border-rule py-3 has-[button.sr-only:focus-visible]:outline-2 has-[button.sr-only:focus-visible]:outline-accent', onRowClick && 'cursor-pointer', rowClass?.(f.original))}>
            {selectable && <input type="checkbox" aria-label="Elegir" className="mt-1 size-4 shrink-0 accent-(--accent)" checked={selected.has(f.original.id)} onChange={e => alternar([f.original.id], e.target.checked)} />}
            <div className="min-w-0 flex-1" onClick={abrir(f)}>
              {abridor(f)}
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 font-medium wrap-anywhere">{celdas(f, 'title').map(c => <span key={c.id}>{pintar(c)}</span>)}</span>
                <span className="shrink-0">{celdas(f, 'value').map(c => <span key={c.id}>{pintar(c)}</span>)}</span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-2">
                {celdas(f, 'sub').filter(c => c.getValue() !== null && c.getValue() !== '').map(c => <span key={c.id}>{pintar(c)}</span>)}
              </div>
            </div>
          </li>
        ))}
      </ul>

      <div className={cn('hidden overflow-x-auto', conEncabezado && enTabla)}>
        <table data-fila="tabla" className="w-full border-collapse text-base" aria-label={label}>
          <thead>
            <tr className="border-b border-ink/40">
              {selectable && <th scope="col" className="py-2 pr-4"><input type="checkbox" aria-label="Elegir todos los visibles" className="block size-4 accent-(--accent)" checked={todos} onChange={e => alternar(idsVisibles, e.target.checked)} /></th>}
              {tabla.getFlatHeaders().map(h => {
                const { meta } = h.column.columnDef
                const orden = h.column.getSortIndex() === 0 && h.column.getIsSorted()
                const ordenable = h.column.getCanSort() && (!manual || manual.sortable?.includes(h.column.id))
                const Flecha = orden === 'desc' ? ArrowDown : ArrowUp
                const alternarOrden = () => (manual ? manual.onSort({ id: h.column.id, desc: orden ? orden === 'asc' : ['fecha', 'monto'].includes(h.column.id) }) : h.column.toggleSorting())
                return (
                  <th key={h.id} scope="col" aria-sort={orden ? (orden === 'desc' ? 'descending' : 'ascending') : undefined} className={cn('py-2 pr-4 align-bottom text-sm whitespace-nowrap text-ink-2 last:pr-0', meta?.align === 'right' && 'text-right', meta?.width)}>
                    {ordenable
                      ? <button type="button" onClick={alternarOrden} className={cn('inline-flex items-center gap-1 font-semibold hover:text-ink', orden && 'text-ink')}>{dibujar(h.column.columnDef.header, h.getContext())}{orden && <Flecha className="size-3.5" aria-hidden />}</button>
                      : dibujar(h.column.columnDef.header, h.getContext())}
                  </th>
                )
              })}
            </tr>
            {columnFilters && !manual && (
              <tr className="border-b border-rule">
                {selectable && <td />}
                {tabla.getFlatHeaders().map(h => (
                  <td key={h.id} className="py-1.5 pr-4 last:pr-0">{h.column.getCanFilter() && h.column.columnDef.header && <FiltroColumna columna={h.column} filas={data} />}</td>
                ))}
              </tr>
            )}
          </thead>
          <tbody>
            {filas.map(f => (
              <tr key={f.id} onClick={abrir(f)}
                className={cn('relative border-b border-rule has-[button.sr-only:focus-visible]:outline-2 has-[button.sr-only:focus-visible]:-outline-offset-2 has-[button.sr-only:focus-visible]:outline-accent', onRowClick && 'cursor-pointer hover:bg-sunken', selectable && selected.has(f.original.id) && 'bg-accent-soft', rowClass?.(f.original))}>
                {selectable && <td className="py-2.5 pr-4"><input type="checkbox" aria-label="Elegir" className="block size-4 accent-(--accent)" checked={selected.has(f.original.id)} onChange={e => alternar([f.original.id], e.target.checked)} /></td>}
                {f.getVisibleCells().map((c, i) => (
                  <td key={c.id} className={cn('py-2.5 pr-4 last:pr-0', c.column.columnDef.meta?.align === 'right' && 'text-right', !c.column.columnDef.meta?.wrap && 'whitespace-nowrap')}>{i === 0 && abridor(f)}{pintar(c)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!filas.length && (typeof empty === 'string' ? <p className="py-8 text-ink-2">{empty}</p> : empty)}

      {nTotal > porPagina && (
        <div className="flex items-center justify-between gap-4 pt-3 text-sm text-ink-2">
          <span className="num">{numero(desde + 1)}–{numero(Math.min(desde + porPagina, nTotal))} de {numero(nTotal)}</span>
          <span className="flex gap-2">
            <Button size="sm" disabled={desde === 0} onClick={() => mover(-1)}>Anterior</Button>
            <Button size="sm" disabled={desde + porPagina >= nTotal} onClick={() => mover(1)}>Siguiente</Button>
          </span>
        </div>
      )}
    </div>
  )
}

function FiltroColumna({ columna, filas }) {
  const valor = columna.getFilterValue() ?? ''
  const nombre = `Filtrar ${typeof columna.columnDef.header === 'string' ? columna.columnDef.header.toLowerCase() : columna.id}`
  const opciones = useMemo(() => (columna.columnDef.meta?.filter === 'select'
    ? [...new Set(filas.map((f, i) => (columna.accessorFn ? columna.accessorFn(f, i) : null)).filter(v => v !== null && v !== undefined && v !== '').map(String))].sort((a, b) => a.localeCompare(b, 'es'))
    : null), [columna, filas])
  if (opciones) return <Select size="sm" aria-label={nombre} value={valor} onChange={e => columna.setFilterValue(e.target.value || undefined)} options={[{ value: '', label: 'Todos' }, ...opciones.map(o => ({ value: o, label: o }))]} className="min-w-28" />
  return <Input size="sm" aria-label={nombre} value={valor} onChange={e => columna.setFilterValue(e.target.value || undefined)} className="min-w-20" />
}
