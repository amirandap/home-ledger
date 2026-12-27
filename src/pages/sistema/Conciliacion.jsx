import { useDeferredValue, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import DataTable from '@/components/DataTable'
import TransactionEditor from '@/components/TransactionEditor'
import { Amount } from '@/components/ui/Amount'
import Button from '@/components/ui/Button'
import { Dialog, Sheet } from '@/components/ui/Dialog'
import { Async, Empty } from '@/components/ui/Feedback'
import { Input } from '@/components/ui/Field'
import { Menu } from '@/components/ui/Menu'
import { Section, UrlTabs, useTab } from '@/components/ui/Page'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import { api } from '@/lib/api'
import { fecha, money, numero, pct, plural } from '@/lib/format'
import { useAction, useApi } from '@/lib/queries'
import { useReversible } from '@/lib/useReversible'

const POR_PAGINA = 50
const cambiar = (ids, accion) => api('/avisos', { method: 'PUT', body: { ids, accion } })
const unir = (id, movimientoId) => api(`/avisos/${id}`, { method: 'PUT', body: { movimiento_id: movimientoId } })

/** Cuánto más (o menos) se cobró de lo que se avisó. */
const deMas = a => Math.abs(a.cargo.monto) - Math.abs(a.monto)

function useAvisos() {
  const { hacer, haciendo } = useReversible()
  const [vinculando, setVinculando] = useState(null)
  const ids = filas => filas.map(a => a.id)
  return {
    haciendo, vinculando, setVinculando,
    aceptar: (filas, luego) => hacer({ run: () => cambiar(ids(filas), 'aceptar'), texto: r => plural(r.cambiados, 'diferencia aceptada', 'diferencias aceptadas'), deshacer: () => cambiar(ids(filas), 'revisar'), luego }),
    revisar: a => hacer({ run: () => cambiar([a.id], 'revisar'), texto: 'La diferencia vuelve a Por decidir', deshacer: () => cambiar([a.id], 'aceptar') }),
    descartar: a => hacer({ run: () => cambiar([a.id], 'descartar'), texto: 'Aviso descartado', deshacer: () => cambiar([a.id], 'reabrir') }),
    recuperar: a => hacer({ run: () => cambiar([a.id], 'reabrir'), texto: 'Aviso recuperado', deshacer: () => cambiar([a.id], 'descartar') }),
    separar: a => hacer({
      run: () => cambiar([a.id], 'reabrir'), texto: 'Aviso y cargo separados',
      deshacer: async () => { await unir(a.id, a.cargo.id); if (a.estado === 'conciliado' && a.delta) await cambiar([a.id], 'aceptar') },
    }),
    vincular: (a, movimientoId) => hacer({ run: () => unir(a.id, movimientoId), texto: 'Aviso unido a su cargo', deshacer: () => cambiar([a.id], 'reabrir'), luego: () => setVinculando(null) }),
  }
}

// ── Columnas ────────────────────────────────────────────────────────────────

const enTelefono = (texto, valor) => <><span className="text-ink-3 fila-tabla:hidden">{texto} </span>{valor}</>
const C = {
  concepto: {
    id: 'concepto', header: 'Concepto', accessorKey: 'concepto', meta: { mobile: 'title', wrap: true, width: 'w-full min-w-52' }, cell: c => {
      const { cargo } = c.row.original
      return <>{c.getValue()}{cargo && cargo.concepto !== c.getValue() && <span className="block text-sm font-normal text-ink-3">En el estado: {cargo.concepto}</span>}</>
    },
  },
  fecha: { id: 'fecha', header: 'Fecha', accessorKey: 'fecha', cell: c => <span className="num">{fecha(c.getValue())}</span> },
  cuenta: { id: 'cuenta', header: 'Cuenta', accessorKey: 'cuenta', cell: c => c.getValue() || <span className="text-warn">Sin cuenta</span> },
  monto: { id: 'monto', header: 'Monto', accessorKey: 'monto', meta: { align: 'right', mobile: 'value' }, cell: c => <Amount value={c.getValue()} currency={c.row.original.moneda} /> },
  avisado: { id: 'avisado', header: 'Avisado', accessorFn: a => Math.abs(a.monto), meta: { align: 'right' }, cell: c => enTelefono('Avisó', <span className="num">{money(c.getValue(), c.row.original.moneda, 2)}</span>) },
  cobrado: { id: 'cobrado', header: 'Cobrado', accessorFn: a => Math.abs(a.cargo?.monto ?? 0), meta: { align: 'right' }, cell: c => enTelefono('Cobró', <span className="num">{money(c.getValue(), c.row.original.moneda, 2)}</span>) },
  diferencia: {
    id: 'diferencia', header: 'Diferencia', accessorFn: deMas, meta: { align: 'right', mobile: 'value' }, cell: c => {
      const a = c.row.original
      const d = c.getValue()
      return Math.abs(d) < 0.01 ? <span className="text-ink-3">—</span> : <span className="num"><b className="font-semibold">{d > 0 && '+'}{money(d, a.moneda, 2)}</b> <span className="text-sm text-ink-3">{pct((Math.abs(d) / Math.abs(a.monto)) * 100)}</span></span>
    },
  },
}
const acciones = cell => ({ id: 'acciones', header: '', enableSorting: false, accessorFn: () => ' ', meta: { align: 'right' }, cell: c => <span className="inline-flex items-center gap-1">{cell(c.row.original)}</span> })

// ── Pantalla ────────────────────────────────────────────────────────────────

export default function Conciliacion() {
  const { get } = useUrlFilters()
  const acc = useAvisos()
  const [editando, setEditando] = useState(null)
  const resumen = useApi('/avisos/resumen')
  const vistas = [
    { key: 'decidir', label: 'Por decidir', n: resumen.data?.por_decidir },
    { key: 'pendiente', label: 'Por confirmar', n: resumen.data?.pendiente.n },
    { key: 'conciliado', label: 'Conciliados' },
    { key: 'descartado', label: 'Descartados' },
  ]
  const vista = useTab(vistas, 'estado')
  const comun = { acc, abrir: a => setEditando(a.cargo?.id ?? -a.id) }
  const decidir = [<Divergentes key="d" {...comun} />, <SinLiquidar key="s" {...comun} />]

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p className="min-w-0 flex-1 basis-72 text-ink-2">{resumen.data && <Frase r={resumen.data} />}</p>
        <Coincidencias />
      </div>
      <UrlTabs items={vistas} param="estado" keep={['tab']} label="Estado de los avisos" />
      {vista === 'decidir' && (resumen.data?.por_decidir === 0
        ? <Empty title="No hay nada por decidir">Todo lo que el banco avisó coincide con el estado de cuenta o espera el próximo.</Empty>
        : <div className="space-y-8">{get('estado') === 'sin_liquidar' ? decidir.reverse() : decidir}</div>)}
      {vista === 'pendiente' && (
        <Lista key="p" estado="pendiente" {...comun} columnas={[C.concepto, C.fecha, C.cuenta, C.monto, acciones(a => (
          <Menu items={[{ label: 'Vincular con un cargo', onSelect: () => acc.setVinculando(a) }, { label: 'Descartar', onSelect: () => acc.descartar(a) }]} />
        ))]} vacio={<Empty title="Ningún aviso espera confirmación">Aquí quedan los consumos que el banco avisó y que todavía no salen en un estado de cuenta.</Empty>} />
      )}
      {vista === 'conciliado' && (
        <Lista key="c" estado="conciliado" {...comun} columnas={[C.concepto, C.fecha, C.cuenta, C.avisado, C.cobrado, C.diferencia, acciones(a => (
          <Menu items={[!!a.delta && { label: 'Volver a revisar la diferencia', onSelect: () => acc.revisar(a) }, { label: 'Separar del cargo', onSelect: () => acc.separar(a) }]} />
        ))]} vacio={<Empty title="Todavía no hay avisos conciliados">Se unen solos al subir un estado de cuenta.</Empty>} />
      )}
      {vista === 'descartado' && (
        <Lista key="x" estado="descartado" {...comun} columnas={[C.concepto, C.fecha, C.cuenta, C.monto, acciones(a => <Button size="sm" disabled={acc.haciendo} onClick={() => acc.recuperar(a)}>Recuperar</Button>)]}
          vacio={<Empty title="No has descartado ningún aviso" />} />
      )}
      {acc.vinculando && <Vincular aviso={acc.vinculando} acc={acc} />}
      {editando !== null && <TransactionEditor transactionId={editando} onClose={() => setEditando(null)} />}
    </>
  )
}

function Frase({ r }) {
  const total = Object.values(r).reduce((a, e) => a + (e?.n || 0), 0)
  if (!total) return 'El banco todavía no ha avisado ningún consumo.'
  return <>El banco avisó {plural(total, 'consumo', 'consumos')}: {numero(r.conciliado.n + r.divergente.n)} ya {r.conciliado.n + r.divergente.n === 1 ? 'salió' : 'salieron'} en un estado de cuenta y {numero(r.pendiente.n)} {r.pendiente.n === 1 ? 'espera' : 'esperan'} el próximo.</>
}

function Divergentes({ acc, abrir }) {
  const [elegidos, setElegidos] = useState(new Set())
  const q = useApi('/avisos', { estado: 'divergente', limit: 500 })
  const filas = q.data?.rows || []
  const marcadas = filas.filter(a => elegidos.has(a.id))
  return (
    <Section title="Se cobró otro monto" note={!marcadas.length && filas.length ? plural(filas.length, 'aviso', 'avisos') : null}
      actions={marcadas.length > 0 && <Button size="sm" variant="primary" loading={acc.haciendo} onClick={() => acc.aceptar(marcadas, () => setElegidos(new Set()))}>Aceptar {plural(marcadas.length, 'diferencia', 'diferencias')}</Button>}>
      <Async query={q}>
        {() => (
          <DataTable label="Avisos con otro monto" data={filas} selectable selected={elegidos} onSelect={setElegidos} onRowClick={abrir} empty="Todos los cargos salieron por el monto avisado."
            columns={[C.concepto, C.fecha, C.cuenta, C.avisado, C.cobrado, C.diferencia, acciones(a => (
              <>
                <Button size="sm" disabled={acc.haciendo} onClick={() => acc.aceptar([a])}>Aceptar</Button>
                <Menu items={[{ label: 'No es el mismo cargo: separar', onSelect: () => acc.separar(a) }]} />
              </>
            ))]} />
        )}
      </Async>
    </Section>
  )
}

function SinLiquidar({ acc, abrir }) {
  const q = useApi('/avisos', { estado: 'sin_liquidar', limit: 500 })
  const filas = q.data?.rows || []
  return (
    <Section title="Nunca se cobró" note={filas.length ? plural(filas.length, 'aviso', 'avisos') : null}>
      <Async query={q}>
        {() => (
          <DataTable label="Avisos que nunca se cobraron" data={filas} onRowClick={abrir} empty="Ningún aviso lleva demasiado tiempo sin aparecer."
            columns={[C.concepto, C.fecha, C.cuenta, C.monto, acciones(a => (
              <>
                <Button size="sm" disabled={acc.haciendo} onClick={() => acc.descartar(a)}>Descartar</Button>
                <Button size="sm" variant="ghost" onClick={() => acc.setVinculando(a)}>Vincular</Button>
              </>
            ))]} />
        )}
      </Async>
    </Section>
  )
}

function Lista({ estado, columnas, abrir, vacio }) {
  const { get, patch } = useUrlFilters()
  const offset = Number(get('desde_fila', 0)) || 0
  const q = useApi('/avisos', { estado, limit: POR_PAGINA, offset }, { placeholderData: (previo, consulta) => (consulta?.queryKey[1]?.estado === estado ? previo : undefined) })
  return (
    <Async query={q} rows={8}>
      {d => (
        <DataTable label="Avisos" data={d.rows} columns={columnas} onRowClick={abrir} empty={vacio}
          manual={{ sort: { id: 'fecha', desc: true }, sortable: [], total: d.total, offset: d.offset, limit: d.limit, onSort: () => {}, onPage: (o, x) => { patch({ desde_fila: o || null }, x); window.scrollTo({ top: 0 }) } }} />
      )}
    </Async>
  )
}

// ── Unir a mano ─────────────────────────────────────────────────────────────

function Vincular({ aviso: a, acc }) {
  const [texto, setTexto] = useState('')
  const q = useDeferredValue(texto.trim())
  const candidatos = useApi(`/avisos/${a.id}/candidatos`, { q }, { placeholderData: previo => previo })
  return (
    <Sheet open onClose={() => acc.setVinculando(null)} title="¿Qué cargo es?" description={`${a.concepto}, ${fecha(a.fecha)}, ${money(Math.abs(a.monto), a.moneda, 2)}`}>
      <Input type="search" aria-label="Buscar un cargo" placeholder="Buscar por comercio o monto" value={texto} onChange={e => setTexto(e.target.value)} />
      <div className="mt-4">
        <Async query={candidatos}>
          {filas => (!filas.length ? <Empty title="Ningún cargo coincide">{q ? 'Prueba con otra palabra.' : 'No hay cargos de esa cuenta en fechas cercanas. Busca por el nombre del comercio.'}</Empty> : (
            <ul className="border-t border-rule">
              {filas.map(m => (
                <li key={m.id} className="flex items-center gap-3 border-b border-rule py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="wrap-anywhere">{m.concepto}</p>
                    <p className="text-sm text-ink-2"><span className="num">{fecha(m.fecha)}</span> · {m.cuenta}</p>
                  </div>
                  <div className="text-right">
                    <Amount value={m.monto} currency={m.moneda} />
                    {Math.abs(m.delta) < 0.01 ? <p className="text-sm text-good">Monto exacto</p> : <p className="num text-sm text-ink-3">{money(Math.abs(m.delta), m.moneda, 2)} {Math.abs(m.monto) > Math.abs(a.monto) ? 'más' : 'menos'}</p>}
                  </div>
                  <Button size="sm" disabled={acc.haciendo} onClick={() => acc.vincular(a, m.id)}>Es este</Button>
                </li>
              ))}
            </ul>
          ))}
        </Async>
      </div>
    </Sheet>
  )
}

// ── Simular y aplicar ───────────────────────────────────────────────────────

function Coincidencias() {
  const [r, setR] = useState(null)
  const { hacer, haciendo } = useReversible()
  const simular = useAction(() => api('/avisos/conciliar', { params: { simular: 1 }, body: {} }), { onSuccess: setR })
  const cambia = !!r && (r.detalle.length > 0 || r.sin_liquidar > 0)
  const aplicar = () => hacer({
    run: () => api('/avisos/conciliar', { body: {} }), texto: x => (x.detalle.length ? `${plural(x.detalle.length, 'aviso unido', 'avisos unidos')} a su cargo` : plural(x.sin_liquidar, 'aviso marcado como no cobrado', 'avisos marcados como no cobrados')),
    deshacer: r.detalle.length ? x => cambiar(x.detalle.map(d => d.aviso_id), 'reabrir') : undefined, luego: () => setR(null),
  })
  return (
    <>
      <Button loading={simular.isPending} onClick={() => simular.mutate()}>Buscar coincidencias</Button>
      <Dialog wide open={!!r} onClose={() => setR(null)} title={cambia ? (r.detalle.length ? `${plural(r.detalle.length, 'aviso coincide', 'avisos coinciden')} con un cargo` : 'Ninguna coincidencia nueva') : 'No hay nada que unir'}
        description={cambia ? 'Todavía no se ha cambiado nada.' : 'Ningún aviso pendiente se parece a un cargo del estado de cuenta. Los demás esperan el próximo.'}
        footer={cambia ? <><Button onClick={() => setR(null)}>Cancelar</Button><Button variant="primary" loading={haciendo} onClick={aplicar}>{r.detalle.length ? `Unir ${numero(r.detalle.length)}` : 'Marcar'}</Button></> : <Button onClick={() => setR(null)}>Cerrar</Button>}>
        {cambia && (
          <>
            {r.divergentes > 0 && <p className="mb-3 text-ink-2">{r.divergentes === 1 ? 'Uno se cobró' : `${numero(r.divergentes)} se cobraron`} por otro monto y quedará{r.divergentes === 1 ? '' : 'n'} en Por decidir.</p>}
            {r.sin_liquidar > 0 && <p className="mb-3 text-ink-2">{plural(r.sin_liquidar, 'aviso lleva', 'avisos llevan')} demasiado tiempo sin aparecer y pasará{r.sin_liquidar === 1 ? '' : 'n'} a Nunca se cobró.</p>}
            <ul className="border-t border-rule">
              {r.detalle.map(d => (
                <li key={d.aviso_id} className="grid grid-cols-1 gap-x-4 gap-y-1 border-b border-rule py-2.5 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
                  <Lado concepto={d.concepto} dia={d.fecha} monto={d.monto} moneda={d.moneda} pre="Avisó" />
                  <ArrowRight className="hidden size-4 text-ink-3 sm:block" aria-hidden />
                  <Lado {...d.cargo} dia={d.cargo.fecha} moneda={d.moneda} pre="Cobró" distinto={d.estado === 'divergente'} />
                </li>
              ))}
            </ul>
          </>
        )}
      </Dialog>
    </>
  )
}

function Lado({ concepto, dia, monto, moneda, pre, distinto }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3">
      <span className="min-w-0 wrap-anywhere">{concepto}<span className="num block text-sm text-ink-3">{pre} el {fecha(dia)}</span></span>
      <span className={distinto ? 'num font-semibold text-warn' : 'num'}>{money(Math.abs(monto), moneda, 2)}</span>
    </div>
  )
}
