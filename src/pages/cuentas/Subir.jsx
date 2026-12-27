import { useRef, useState, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { FileUp, LoaderCircle } from 'lucide-react'
import { cn } from '@/lib/cn'
import { api } from '@/lib/api'
import { fecha, mesLargo, money, numero, plural } from '@/lib/format'
import { useApi } from '@/lib/queries'
import Button from '@/components/ui/Button'
import { Field, Input, Select } from '@/components/ui/Field'
import { Section } from '@/components/ui/Page'
import Status from '@/components/ui/Status'

// La cola vive fuera del componente: al abrir un resultado y volver, sigue ahí,
// y cambiar de pestaña no corta lo que se está subiendo.
let cola = []
let clave = '' // el banco usa la misma en todos sus PDF: se escribe una vez
let siguienteId = 0
const oyentes = new Set()
const poner = nueva => { cola = nueva; oyentes.forEach(f => f()) }
const cambiar = (id, datos) => poner(cola.map(x => (x.id === id ? { ...x, ...datos } : x)))
const suscribir = f => { oyentes.add(f); return () => oyentes.delete(f) }

const PIDE_CLAVE = 'PDF_PASSWORD_REQUIRED'
const PIDE_FORMATO = 'NO_PARSER_MATCHED'

/** De uno en uno: así se ve el avance y dos estados de la misma cuenta no se pisan. */
async function procesar(qc) {
  if (cola.some(x => x.estado === 'leyendo')) return
  for (let x; (x = cola.find(y => y.estado === 'espera'));) {
    const enviada = clave
    cambiar(x.id, { estado: 'leyendo' })
    const cuerpo = new FormData()
    if (enviada) cuerpo.append('clave', enviada)
    if (x.formato) cuerpo.append('plantilla', x.formato)
    cuerpo.append('archivos', x.archivo)
    const r = await api('/importar', { body: cuerpo }).then(d => d.resultados[0], e => ({ ok: false, error: e.message, codigo: 'SIN_RESPUESTA' }))
    if (r.ok) { cambiar(x.id, { estado: 'listo', r }); qc.invalidateQueries() } else cambiar(x.id, { estado: 'error', r, claveMala: !!enviada && r.codigo === PIDE_CLAVE })
  }
}

export default function Subir() {
  const qc = useQueryClient()
  const lista = useSyncExternalStore(suscribir, () => cola)
  const input = useRef(null)
  const [encima, setEncima] = useState(false)

  const agregar = archivos => {
    poner([...cola, ...[...archivos].map(archivo => ({ id: ++siguienteId, archivo, estado: 'espera' }))])
    procesar(qc)
  }
  const reintentar = (cuales, datos) => { poner(cola.map(x => (cuales(x) ? { ...x, ...datos, estado: 'espera' } : x))); procesar(qc) }
  const abrirCon = texto => { clave = texto; reintentar(x => x.estado === 'error' && x.r.codigo === PIDE_CLAVE) }
  const soltar = e => { e.preventDefault(); setEncima(false); if (e.dataTransfer.files.length) agregar(e.dataTransfer.files) }

  const faltan = lista.filter(x => x.estado === 'espera' || x.estado === 'leyendo').length
  const listos = lista.filter(x => x.estado === 'listo').length
  const titulo = faltan ? `Leyendo ${numero(lista.length - faltan + 1)} de ${numero(lista.length)}`
    : !listos ? 'Nada se importó' : listos === lista.length ? plural(listos, 'archivo leído', 'archivos leídos') : `${numero(listos)} de ${plural(lista.length, 'archivo leído', 'archivos leídos')}`

  return (
    <div className="space-y-10">
      <div onDragOver={e => { e.preventDefault(); setEncima(true) }} onDragLeave={e => !e.currentTarget.contains(e.relatedTarget) && setEncima(false)} onDrop={soltar}
        className={cn('flex flex-col gap-4 rounded-md border border-dashed px-5 py-6 transition-colors sm:flex-row sm:items-center sm:justify-between sm:px-8 sm:py-12', encima ? 'border-accent bg-accent-soft' : 'border-edge')}>
        <div>
          <p className="text-lg font-semibold"><span className="md:hidden">Sube tus estados de cuenta</span><span className="hidden md:inline">{encima ? 'Suéltalos' : 'Suelta aquí tus estados de cuenta'}</span></p>
          <p className="mt-1 text-ink-2">El PDF, CSV o Excel que da el banco, hasta 25 MB cada uno. También comprobantes en PDF.</p>
        </div>
        <Button variant="primary" icon={FileUp} onClick={() => input.current.click()}>Elegir archivos</Button>
        <input ref={input} type="file" multiple accept=".pdf,.csv,.xls,.xlsx" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={e => { agregar(e.target.files); e.target.value = '' }} />
      </div>

      {lista.length > 0 && (
        <Section title={<span role="status">{titulo}</span>} actions={!faltan && <Button size="sm" variant="ghost" className="-mr-2.5" onClick={() => poner([])}>Limpiar la lista</Button>}>
          <ul>
            {lista.map(x => (
              <li key={x.id} className="border-b border-rule py-3.5 last:border-0">
                {x.estado === 'listo' ? (x.r.clase === 'estado' ? <Estado x={x} /> : <Comprobante x={x} />) : <Pendiente x={x} abrirCon={abrirCon} reintentar={datos => reintentar(y => y.id === x.id, datos)} />}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  )
}

function Fila({ titulo, to, archivo, estado, children }) {
  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <p className="-mt-px min-w-0 font-medium wrap-anywhere">{to ? <Link to={to} className="hover:underline">{titulo}</Link> : titulo}</p>
        {estado}
      </div>
      {children}
      {archivo && <p className="mt-0.5 text-sm wrap-anywhere text-ink-3">{archivo}</p>}
    </>
  )
}

function Estado({ x: { archivo, r } }) {
  const partes = [
    r.nuevos ? plural(r.nuevos, 'movimiento nuevo', 'movimientos nuevos') : r.repetidos === 1 ? 'Su único movimiento ya estaba' : `Sus ${numero(r.repetidos)} movimientos ya estaban`,
    r.nuevos > 0 && r.repetidos > 0 && plural(r.repetidos, 'ya estaba', 'ya estaban'),
    r.conciliados > 0 && plural(r.conciliados, 'aviso confirmado', 'avisos confirmados'),
    r.vinculados > 0 && plural(r.vinculados, 'pago vinculado', 'pagos vinculados'),
  ].filter(Boolean)
  return (
    <Fila titulo={`${r.cuenta || r.terminal}, ${mesLargo(r.mes, true)}`} to={`/cuentas?tab=estados&estado=${r.id}`} archivo={archivo.name}
      estado={r.nuevos ? <Status tone="good">Importado</Status> : r.enlazado ? <Status tone="good">Original guardado</Status> : <Status tone="idle">Ya estaba</Status>}>
      <p className="text-ink-2">{partes.join(', ')}.</p>
      {r.factura && <p className="text-ink-2">{r.factura.creada ? 'Se creó su pago en la agenda.' : 'Su pago en la agenda quedó al día.'} <Link className="link" to={`/pagos?factura=${r.factura.id}`}>Ver pago</Link></p>}
      {r.divergentes > 0 && <Aviso to="/sistema?tab=conciliacion&estado=divergente" accion="Revisar">{plural(r.divergentes, 'aviso se cobró', 'avisos se cobraron')} por otro monto.</Aviso>}
      {!r.cuenta_id && <Aviso to="/cuentas?tab=terminales" accion="Asignar">{r.terminal} no está asignado a ninguna cuenta.</Aviso>}
      {r.ignorados > 0 && <Aviso>{r.ignorados === 1 ? 'Una línea no se pudo leer y quedó fuera.' : `${numero(r.ignorados)} líneas no se pudieron leer y quedaron fuera.`}</Aviso>}
    </Fila>
  )
}
const Aviso = ({ to, accion, children }) => <p className="text-warn">{children}{to && <> <Link className="link" to={to}>{accion}</Link></>}</p>

function Comprobante({ x: { archivo, r } }) {
  return (
    <Fila titulo={`Comprobante${r.monto ? ` de ${money(r.monto, r.moneda, 2)}` : ''}${r.fecha ? `, ${fecha(r.fecha)}` : ''}`} archivo={archivo.name} estado={r.ya_estaba ? <Status tone="idle">Ya estaba</Status> : <Status tone="good">Guardado</Status>}>
      {r.notas && <p className="text-ink-2">{r.notas}</p>}
      {r.movimiento ? <p className="text-ink-2">Quedó unido a {r.movimiento.concepto}, {fecha(r.movimiento.fecha)}.</p> : <Aviso>Ningún cargo coincide todavía. Vuelve a subirlo cuando llegue el estado de cuenta.</Aviso>}
    </Fila>
  )
}

function Pendiente({ x, abrirCon, reintentar }) {
  if (x.estado === 'espera') return <Fila titulo={x.archivo.name} estado={<Status tone="wait">En espera</Status>} />
  if (x.estado === 'leyendo') return <Fila titulo={x.archivo.name} estado={<Status tone="info" icon={Girando}>Leyendo</Status>} />
  const { codigo, error } = x.r
  return (
    <Fila titulo={x.archivo.name} estado={<Status tone="bad">No se importó</Status>}>
      <p className="max-w-prose text-ink-2">{x.claveMala ? 'La contraseña no abre este PDF. Prueba con otra.' : error}</p>
      {codigo === PIDE_CLAVE && <Clave onEnviar={abrirCon} />}
      {codigo === PIDE_FORMATO && <Formato archivo={x.archivo} onElegir={formato => reintentar({ formato })} />}
      {codigo && codigo !== PIDE_CLAVE && codigo !== PIDE_FORMATO && <Button size="sm" className="mt-2" onClick={() => reintentar()}>Reintentar</Button>}
    </Fila>
  )
}
const Girando = ({ className, ...p }) => <LoaderCircle className={cn('animate-spin', className)} {...p} />

function Clave({ onEnviar }) {
  const [texto, setTexto] = useState('')
  return (
    <form className="mt-3 flex items-end gap-2" onSubmit={e => { e.preventDefault(); onEnviar(texto) }}>
      <Field label="Contraseña del PDF" className="w-full sm:w-64"><Input type="password" autoComplete="off" required value={texto} onChange={e => setTexto(e.target.value)} /></Field>
      <Button type="submit">Abrir</Button>
    </form>
  )
}

function Formato({ archivo, onElegir }) {
  const [elegido, setElegido] = useState('')
  const q = useApi('/importar/plantillas', undefined, { staleTime: Infinity })
  const ext = archivo.name.split('.').pop().toLowerCase()
  const opciones = (q.data || []).filter(p => !p.tipos.length || p.tipos.includes(ext))
  if (!opciones.length) return null
  return (
    <form className="mt-3 flex items-end gap-2" onSubmit={e => { e.preventDefault(); onElegir(elegido) }}>
      <Field label="Formato" className="w-full min-w-0 sm:w-72">
        <Select required value={elegido} onChange={e => setElegido(e.target.value)} options={[{ value: '', label: 'Elige el banco' }, ...opciones.map(p => ({ value: p.id, label: p.nombre }))]} />
      </Field>
      <Button type="submit">Leer</Button>
    </form>
  )
}
