import { useMemo, useState } from 'react'
import { Download, Pencil, Plus } from 'lucide-react'
import { api, urlArchivo } from '@/lib/api'
import { fecha, mayuscula } from '@/lib/format'
import { useAction, useApi } from '@/lib/queries'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import DataTable from '@/components/DataTable'
import FilterBreadcrumb from '@/components/FilterBreadcrumb'
import Button from '@/components/ui/Button'
import { Sheet } from '@/components/ui/Dialog'
import { Async, Empty } from '@/components/ui/Feedback'
import { Field, Input, Select } from '@/components/ui/Field'
import { Menu } from '@/components/ui/Menu'
import { Figure, Figures, PageHeader } from '@/components/ui/Page'
import { Tag } from '@/components/ui/Status'
import { Estado, Exacto, exacto, frecuencia, nombrePeriodo } from './comun'
import { useAccionesPlantilla } from './Recurrentes'

const pruebas = p => p.documentos.filter(d => d.tipo !== 'factura')

/** Todos los períodos de una factura recurrente: cuándo se pagó cada uno y con qué se comprueba. */
export default function Historial({ id, onEditar }) {
  const q = useApi(`/facturas/plantillas/${id}`)
  return (
    <>
      <FilterBreadcrumb items={[{ label: 'Pagos', to: '/pagos' }, { label: 'Recurrentes', to: '/pagos?tab=recurrentes' }, { label: q.data?.plantilla.nombre || (q.isError ? 'Factura recurrente' : '…') }]} />
      <Async query={q} rows={10}>{d => <Detalle d={d} onEditar={onEditar} />}</Async>
    </>
  )
}

function Detalle({ d: { plantilla: p, periodos }, onEditar }) {
  const { get, patch } = useUrlFilters()
  const [agregar, setAgregar] = useState(false)
  const acciones = useAccionesPlantilla({ onEditar, onEliminada: () => patch({ plantilla: null, anio: null }) })
  const crear = useAction(cuerpo => api(`/facturas/plantillas/${p.id}/periodos`, { body: cuerpo }), { ok: x => `${mayuscula(nombrePeriodo(x.periodo))} se agregó`, onSuccess: () => setAgregar(false) })

  const anioDe = x => (/^\d{4}-/.test(x.periodo) ? x.periodo : x.vence || '').slice(0, 4)
  const anios = [...new Set(periodos.map(anioDe).filter(Boolean))].sort().reverse()
  const anio = anios.includes(get('anio')) ? get('anio') : ''
  const lista = anio ? periodos.filter(x => anioDe(x) === anio) : periodos

  const cuentan = lista.filter(x => x.estado !== 'cancelada')
  const pagados = cuentan.filter(x => x.estado === 'pagada')
  const faltan = cuentan.filter(x => ['vencida', 'sin_registro'].includes(x.estado))
  const sinPrueba = pagados.filter(x => !x.pagos.length && !pruebas(x).length)
  const entra = p.sentido === 'entra'
  const suma = m => pagados.reduce((s, x) => s + x[m].total, 0)

  const columnas = useMemo(() => [
    { id: 'periodo', header: 'Período', accessorFn: x => (/^\d{4}/.test(x.periodo) ? x.periodo : x.vence), meta: { mobile: 'title', width: 'w-[20%]' }, cell: ({ row: { original: x } }) => <span className="font-medium">{mayuscula(nombrePeriodo(x.periodo))}</span> },
    { id: 'estado', header: 'Estado', accessorFn: x => x.estado, meta: { width: 'w-[17%]' }, cell: ({ row: { original: x } }) => <Estado p={{ ...x, sentido: p.sentido }} /> },
    { id: 'vence', header: 'Vence', accessorFn: x => x.vence, meta: { width: 'w-[13%]', mobile: 'hide' }, cell: ({ row: { original: x } }) => fecha(x.vence, { anio: null }) },
    { id: 'pagada', header: entra ? 'Cobrada el' : 'Pagada el', accessorFn: x => x.pagada_el || null, meta: { width: 'w-[15%]' }, cell: ({ row: { original: x } }) => (x.pagada_el ? <span className="num">{fecha(x.pagada_el, { anio: null })}</span> : null) },
    { id: 'prueba', header: 'Comprobante', enableSorting: false, accessorFn: x => (x.pagos.length || x.documentos.length ? 1 : null), meta: { wrap: true }, cell: ({ row: { original: x } }) => <Prueba p={x} /> },
    { id: 'monto', header: 'Monto', accessorFn: x => (x.id ? x.dop.total || x.usd.total : null), meta: { align: 'right', mobile: 'value', width: 'w-[14%]' }, cell: ({ row: { original: x } }) => (x.id
      ? x.sin_monto ? <span className="text-ink-3">Sin monto</span> : <Exacto dop={x.dop.total} usd={x.usd.total} />
      : <Button size="sm" icon={Plus} onClick={() => crear.mutate({ periodo: x.periodo })} loading={crear.isPending && crear.variables?.periodo === x.periodo}>Registrar</Button>) },
  // eslint-disable-next-line react-hooks/exhaustive-deps -- crear es estable salvo su estado de carga
  ], [p.sentido, crear.isPending])

  return (
    <>
      <PageHeader title={p.nombre} lead={[p.proveedor !== p.nombre && p.proveedor, p.clase === 'fija' && p.monto > 0 && `${exacto(p.monto, p.moneda)}${p.variable ? ' aprox.' : ''}`, frecuencia(p).toLowerCase(), p.automatica && 'débito automático'].filter(Boolean).join(' · ')}
        actions={<>
          {!p.activa && <Tag>En pausa</Tag>}
          <Button icon={Pencil} onClick={() => onEditar(p)}>Editar</Button>
          <Menu label="Más acciones" items={[
            p.clase === 'fija' && { label: 'Agregar un período', icon: Plus, onSelect: () => setAgregar(true) },
            { label: 'Descargar en CSV', icon: Download, onSelect: () => descargar(p, lista) },
            ...acciones({ ...p, periodos: periodos.filter(x => x.id).length }).slice(1),
          ]} />
        </>}>
        {p.notas && <p className="mt-3 max-w-prose whitespace-pre-line text-ink-2">{p.notas}</p>}
      </PageHeader>

      <Figures className="mb-8">
        <Figure label={`${entra ? 'Cobrado' : 'Pagado'}${anio ? ` en ${anio}` : ' en total'}`} value={suma('dop') || !suma('usd') ? exacto(suma('dop')) : exacto(suma('usd'), 'USD')} note={suma('dop') > 0 && suma('usd') > 0 ? `más ${exacto(suma('usd'), 'USD')}` : null} />
        <Figure label={entra ? 'Períodos cobrados' : 'Períodos pagados'} value={`${pagados.length} de ${cuentan.length}`} note={pagados[0]?.pagada_el ? `el último, el ${fecha(pagados[0].pagada_el)}` : null} />
        <Figure label="Atrasados o sin registro" value={faltan.length} tone={faltan.length ? 'bad' : undefined} note={faltan.length ? faltan.slice(0, 2).map(x => nombrePeriodo(x.periodo)).join(', ') + (faltan.length > 2 ? ` y ${faltan.length - 2} más` : '') : 'Ninguno'} />
        <Figure label="Pagados sin comprobar" value={sinPrueba.length} note={sinPrueba.length ? 'marcados a mano, sin movimiento ni archivo' : 'Todos tienen respaldo'} />
      </Figures>

      {anios.length > 1 && <div className="mb-3 w-40"><Select size="sm" aria-label="Año" value={anio} onChange={e => patch({ anio: e.target.value })} options={[{ value: '', label: 'Todos los años' }, ...anios]} /></div>}
      {periodos.length
        ? <DataTable data={lista} columns={columnas} label={`Períodos de ${p.nombre}`} getRowId={x => String(x.id ?? x.periodo)} pageSize={36} onRowClick={x => x.id && patch({ factura: x.id })} />
        : <Empty title="Todavía no tiene períodos" action={p.clase === 'fija' && <Button onClick={() => crear.mutate({})} loading={crear.isPending}>Crear el primero</Button>}>{p.clase === 'fija' ? 'Se crean solos al llegar su mes.' : 'Llegan con cada estado de cuenta que importes.'}</Empty>}
      {agregar && <NuevoPeriodo p={p} crear={crear} onClose={() => setAgregar(false)} />}
    </>
  )
}

/** Con qué se comprueba: el movimiento del banco y los archivos. */
function Prueba({ p }) {
  if (!p.pagos.length && !p.documentos.length) return null
  return (
    <span className="flex flex-col text-sm">
      {p.pagos.map(x => <span key={x.id} className="text-ink-2">{x.cuenta}{p.pagos.length > 1 && `, ${exacto(x.monto, x.moneda)}`}</span>)}
      {p.documentos.map(d => {
        const nombre = d.tipo === 'estado' ? 'Estado de cuenta' : d.nombre
        return d.disponible ? <a key={d.id} href={urlArchivo(d.id)} target="_blank" rel="noreferrer" className="link w-fit max-w-64 truncate">{nombre}</a> : <span key={d.id} className="text-ink-3">{nombre}</span>
      })}
    </span>
  )
}

function NuevoPeriodo({ p, crear, onClose }) {
  const [v, setV] = useState({ periodo: '', vence: '', monto: p.monto || '' })
  const poner = k => e => setV(x => ({ ...x, [k]: e.target.value }))
  const suelto = v.periodo && !/^\d{4}-\d{2}(-\d{2})?$/.test(v.periodo)
  return (
    <Sheet open onClose={onClose} title="Agregar un período" description={p.nombre}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button type="submit" form="periodo" variant="primary" loading={crear.isPending}>Agregar</Button></>}>
      <form id="periodo" className="flex flex-col gap-5" onSubmit={e => { e.preventDefault(); crear.mutate({ periodo: v.periodo.trim() || undefined, vence: v.vence || undefined, monto: v.monto === '' ? undefined : v.monto }) }}>
        <Field label="Período" optional hint="Un mes como 2026-12, o un nombre para un pago único, como Depósito. Vacío: el que sigue."><Input value={v.periodo} onChange={poner('periodo')} maxLength={20} autoFocus /></Field>
        <Field label="Vence" optional={!suelto} hint={suelto ? undefined : 'Vacío: el día que le toca.'}><Input type="date" value={v.vence} onChange={poner('vence')} required={!!suelto} /></Field>
        <Field label={`Monto en ${p.moneda === 'USD' ? 'US$' : 'RD$'}`} optional><Input type="number" inputMode="decimal" min="0" step="0.01" value={v.monto} onChange={poner('monto')} /></Field>
      </form>
    </Sheet>
  )
}

const ESTADO_CSV = { pagada: 'Pagada', vencida: 'Vencida', por_confirmar: 'Por confirmar', pendiente: 'Pendiente', cancelada: 'Saltada', superada: 'Pasó a la siguiente', sin_registro: 'Sin registro' }

function descargar(p, lista) {
  // Un texto que empieza por = + - @ lo ejecuta la hoja de cálculo como fórmula.
  const celda = c => { const t = String(c ?? ''); return `"${(/^[=+\-@\t]/.test(t) && Number.isNaN(Number(t)) ? `'${t}` : t).replace(/"/g, '""')}"` }
  const filas = [
    ['Período', 'Vence', 'Estado', 'Pagada el', 'Monto RD$', 'Monto US$', 'Cuenta', 'Concepto en el banco', 'Comprobantes', 'Nota'],
    ...[...lista].reverse().map(x => [x.periodo, x.vence, ESTADO_CSV[x.estado], x.pagada_el, x.dop?.total || '', x.usd?.total || '', x.pagos.map(y => y.cuenta).join('; '), x.pagos.map(y => y.concepto).join('; '), x.documentos.map(y => y.nombre).join('; '), x.notas]),
  ]
  const url = URL.createObjectURL(new Blob([`\ufeff${filas.map(f => f.map(celda).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: `${p.nombre} - pagos.csv` })
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
