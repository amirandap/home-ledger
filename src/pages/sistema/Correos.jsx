import { useDeferredValue, useState } from 'react'
import { Link } from 'react-router-dom'
import { Search } from 'lucide-react'
import { cn } from '@/lib/cn'
import { fecha, haceCuanto, mesLargo, plural } from '@/lib/format'
import { useApi } from '@/lib/queries'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import DataTable from '@/components/DataTable'
import TransactionEditor from '@/components/TransactionEditor'
import { Amount } from '@/components/ui/Amount'
import Button from '@/components/ui/Button'
import { Sheet } from '@/components/ui/Dialog'
import { Async, Empty } from '@/components/ui/Feedback'
import { Input } from '@/components/ui/Field'
import { UrlTabs, useTab } from '@/components/ui/Page'
import Status from '@/components/ui/Status'

const POR_PAGINA = 50
const ESTADO = { guardado: ['good', 'Guardado'], sin_reconocer: ['idle', 'Sin reconocer'], error: ['bad', 'Falló'] }
const QUE_HACER = {
  sin_reconocer: 'Si es un consumo o un estado de cuenta, el banco cambió el formato de sus correos: hay que enseñárselo al servicio que los lee y reenviar este.',
  error: 'Vuelve a ejecutarlo en n8n: se procesa de nuevo, sin duplicar nada.',
}
const Resultado = ({ estado }) => <Status tone={ESTADO[estado][0]}>{ESTADO[estado][1]}</Status>
const hora = utc => new Date(`${utc.replace(' ', 'T')}Z`).toLocaleString('es-DO', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const deEstado = e => `Estado de ${e.cuenta || 'una cuenta sin asignar'}${e.archivo.mes ? `, ${mesLargo(e.archivo.mes, true)}` : ''}`

const COLUMNAS = [
  { id: 'asunto', header: 'Correo', accessorKey: 'asunto', meta: { mobile: 'title', wrap: true, width: 'min-w-52' }, cell: c => <>{c.getValue() || 'Sin asunto'}<span className="block text-sm font-normal wrap-anywhere text-ink-3">{c.row.original.de}</span></> },
  {
    id: 'dejo', header: 'Qué dejó', accessorFn: e => (e.aviso ? e.aviso.concepto : e.archivo ? deEstado(e) : e.motivo), meta: { wrap: true, width: 'w-1/2' }, cell: c => {
      const { aviso } = c.row.original
      return aviso ? <span className="wrap-anywhere">{aviso.concepto} <Amount value={aviso.monto} currency={aviso.moneda} className="ml-1" /></span> : <span className="wrap-anywhere text-ink-2">{c.getValue() || '—'}</span>
    },
  },
  { id: 'recibido', header: 'Recibido', accessorKey: 'recibido', cell: c => <span className="num">{haceCuanto(c.getValue())}</span> },
  { id: 'estado', header: 'Resultado', accessorKey: 'estado', meta: { mobile: 'value' }, cell: c => <Resultado estado={c.getValue()} /> },
]

/** ¿Siguen entrando los correos del banco? */
export default function Correos() {
  const { get, patch } = useUrlFilters()
  const [texto, setTexto] = useState('')
  const [abierto, setAbierto] = useState(null)
  const [editando, setEditando] = useState(null)
  const resumen = useApi('/correos/resumen')
  const n = resumen.data?.conteos
  const vistas = [{ key: 'todos', label: 'Todos' }, { key: 'error', label: 'Fallaron', n: n?.error }, { key: 'sin_reconocer', label: 'Sin reconocer', n: n?.sin_reconocer }, { key: 'guardado', label: 'Guardados' }]
  const vista = useTab(vistas, 'estado')
  const estado = vista === 'todos' ? null : vista
  const q = useDeferredValue(texto.trim())
  const lista = useApi('/correos', { estado, q, limit: POR_PAGINA, offset: q ? 0 : Number(get('desde_fila', 0)) || 0 }, { placeholderData: (previo, consulta) => (consulta?.queryKey[1]?.estado === estado ? previo : undefined) })

  return (
    <Async query={resumen} rows={8}>
      {r => (
        <>
          <Frescura r={r} />
          {r.salud !== 'vacio' && (
            <>
              <UrlTabs items={vistas} param="estado" keep={['tab']} label="Resultado de los correos" />
              <span className="relative mb-3 block sm:w-72">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
                <Input type="search" aria-label="Buscar en los correos" placeholder="Asunto, remitente o motivo" maxLength={120} value={texto} onChange={e => setTexto(e.target.value)} className="pl-9" />
              </span>
              <Async query={lista} rows={8}>
                {d => (
                  <DataTable label="Correos recibidos" data={d.rows} columns={COLUMNAS} onRowClick={setAbierto}
                    empty={q ? 'Ningún correo coincide con esa búsqueda.' : estado === 'error' ? 'Ningún correo ha fallado.' : estado === 'sin_reconocer' ? 'Se reconocieron todos.' : 'No hay correos guardados.'}
                    manual={{ sort: { id: 'recibido', desc: true }, sortable: [], onSort: () => {}, total: d.total, offset: d.offset, limit: d.limit, onPage: o => { setTexto(''); patch({ desde_fila: o || null }); window.scrollTo({ top: 0 }) } }} />
                )}
              </Async>
            </>
          )}
          {abierto && editando === null && <Detalle correo={abierto} onClose={() => setAbierto(null)} onEditar={setEditando} />}
          {editando !== null && <TransactionEditor transactionId={editando} onClose={() => { setEditando(null); setAbierto(null) }} />}
        </>
      )}
    </Async>
  )
}

const cuanto = horas => (horas < 48 ? plural(horas, 'hora', 'horas') : plural(Math.floor(horas / 24), 'día', 'días'))

function Frescura({ r }) {
  if (r.salud === 'vacio') {
    return <Empty title="Todavía no ha entrado ningún correo">{r.ingesta_configurada ? 'Aparecen aquí cuando n8n reenvía el primero.' : 'El servidor los rechaza: falta definir INGEST_API_KEY.'}</Empty>
  }
  const bien = r.salud === 'al_dia'
  return (
    <div className="mb-6">
      <h2 className={cn('text-xl', r.salud === 'detenido' && 'text-bad', r.salud === 'atrasado' && 'text-warn')}>
        {bien ? `Siguen entrando: el último llegó ${haceCuanto(r.ultimo)}` : `Hace ${cuanto(r.horas)} que no entra ningún correo`}
      </h2>
      {!r.ingesta_configurada ? <p className="mt-1 max-w-prose text-ink-2">El servidor los rechaza: falta definir INGEST_API_KEY.</p>
        : !bien && <p className="mt-1 max-w-prose text-ink-2">Los consumos recientes pueden faltar. Revisa {r.flujo ? `el flujo "${r.flujo}"` : 'el flujo que los reenvía'} en n8n.</p>}
    </div>
  )
}

function Detalle({ correo: e, onClose, onEditar }) {
  const extra = useApi(`/correos/${e.id}`).data
  const datos = [['De', e.de], ['Buzón', extra?.buzon], ['Recibido', hora(e.recibido)], ['Formato', extra?.plantilla], ['Identificador', extra?.message_id]].filter(([, v]) => v)
  return (
    <Sheet open onClose={onClose} title={e.asunto || 'Sin asunto'} footer={e.aviso && <Button variant="primary" onClick={() => onEditar(e.aviso.movimiento_id ?? -e.aviso.id)}>Ver movimiento</Button>}>
      <Resultado estado={e.estado} />
      {e.motivo && <p className="mt-2 wrap-anywhere">{e.motivo}</p>}
      {QUE_HACER[e.estado] && <p className="mt-2 text-ink-2">{QUE_HACER[e.estado]}</p>}
      {e.aviso && (
        <div className="mt-3 flex items-start justify-between gap-4 border-y border-rule py-3">
          <div className="min-w-0"><p className="font-medium wrap-anywhere">{e.aviso.concepto}</p><p className="text-sm text-ink-2">{fecha(e.aviso.fecha)} · {e.cuenta || 'Sin cuenta'}</p></div>
          <Amount value={e.aviso.monto} currency={e.aviso.moneda} />
        </div>
      )}
      {e.archivo && (
        <div className="mt-3 border-y border-rule py-3">
          <Link to={`/cuentas?tab=estados&estado=${e.archivo.id}`} className="link font-medium">{deEstado(e)}</Link>
          <p className="text-sm text-ink-2">{plural(e.archivo.lineas || 0, 'línea', 'líneas')}</p>
        </div>
      )}
      <dl className="mt-5 grid grid-cols-[auto_1fr] gap-x-5 gap-y-2">
        {datos.map(([k, v]) => <div key={k} className="contents"><dt className="text-ink-2">{k}</dt><dd className="min-w-0 wrap-anywhere">{v}</dd></div>)}
      </dl>
    </Sheet>
  )
}
