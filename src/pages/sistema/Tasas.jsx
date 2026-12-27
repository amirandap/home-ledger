import { useMemo, useState } from 'react'
import DataTable from '@/components/DataTable'
import Button from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Async, Empty } from '@/components/ui/Feedback'
import { Field, Input } from '@/components/ui/Field'
import { Menu } from '@/components/ui/Menu'
import { api } from '@/lib/api'
import { mayuscula, mesLargo, numero, plural } from '@/lib/format'
import { useApi } from '@/lib/queries'
import { useReversible } from '@/lib/useReversible'

const FUENTES = { api: 'Promedio del mes', bcrd: 'Banco Central', manual: 'Corregida a mano' }
const nombreMes = mes => mayuscula(mesLargo(mes, true))
const poner = (mes, usdDop) => api(`/tasas/${mes}`, { method: 'PUT', body: { usd_dop: usdDop } })
const traer = meses => api('/tasas/traer', { body: meses ? { meses } : {} })
const quitar = mes => api(`/tasas/${mes}`, { method: 'DELETE' })
const listaMeses = meses => new Intl.ListFormat('es').format(meses.map(m => mesLargo(m, true)))

/** Vuelve un mes a como estaba. Una que vino del proveedor se vuelve a pedir, para que no quede como corregida. */
const devolver = (mes, antes) => (antes.usd_dop === null ? quitar(mes) : antes.fuente === 'manual' ? poner(mes, antes.usd_dop) : traer([mes]))

export default function Tasas() {
  const q = useApi('/tasas')
  const { hacer, haciendo } = useReversible()
  const [editando, setEditando] = useState(null)

  const columnas = useMemo(() => [
    { id: 'mes', header: 'Mes', accessorKey: 'mes', meta: { mobile: 'title' }, cell: c => nombreMes(c.getValue()) },
    {
      id: 'tasa', header: 'RD$ por US$', accessorFn: t => t.usd_dop ?? 0, meta: { align: 'right', mobile: 'value' },
      cell: c => { const t = c.row.original; return t.usd_dop === null ? <span className="font-medium text-warn">Sin tasa</span> : <span className="num font-medium">{numero(t.usd_dop, 2)}</span> },
    },
    {
      id: 'cambio', header: 'Cambio', accessorKey: 'cambio', meta: { align: 'right', mobile: 'hide' },
      cell: c => (c.getValue() === null ? <span className="text-ink-3">—</span> : <span className="num text-ink-2">{c.getValue() >= 0.005 && '+'}{numero(c.getValue(), 2)}</span>),
    },
    {
      id: 'fuente', header: 'De dónde sale', accessorFn: t => FUENTES[t.fuente] || 'Sin tasa', meta: { width: 'w-full pl-6' }, cell: c => {
        const t = c.row.original
        return <span className="text-ink-2 fila-tabla:pl-6">{t.fuente ? c.getValue() : t.estimada.mes ? `Se usa la de ${mesLargo(t.estimada.mes, true)}: ${numero(t.estimada.usd_dop, 2)}` : `Se usa la de respaldo: ${numero(t.estimada.usd_dop, 2)}`}</span>
      },
    },
    { id: 'uso', header: 'Movimientos en US$', accessorKey: 'en_usd', meta: { align: 'right' }, cell: c => (c.getValue() ? <span className="num text-ink-2">{numero(c.getValue())}<span className="fila-tabla:hidden"> en US$</span></span> : <span className="text-ink-3 fila-tarjeta:hidden">—</span>) },
    {
      id: 'acciones', header: '', enableSorting: false, accessorFn: () => ' ', meta: { align: 'right' }, cell: c => {
        const t = c.row.original
        return (
          <span className="inline-flex items-center gap-1">
            <Button size="sm" variant={t.usd_dop === null ? 'secondary' : 'ghost'} onClick={() => setEditando(t)}>{t.usd_dop === null ? 'Poner tasa' : 'Corregir'}</Button>
            {t.fuente === 'manual' && <Menu items={[{ label: 'Usar la del proveedor', onSelect: () => hacer({ run: () => traer([t.mes]), texto: r => (r.sin_datos.length ? 'El proveedor no tiene ese mes: quedó la tuya' : `${nombreMes(t.mes)}: tasa del proveedor`), deshacer: () => poner(t.mes, t.usd_dop) }) }]} />}
          </span>
        )
      },
    },
  ], [hacer])

  return (
    <Async query={q} rows={10}>
      {({ meses, proveedor }) => {
        const filas = meses.map((t, i) => ({ ...t, id: t.mes, cambio: t.usd_dop !== null && meses[i + 1]?.usd_dop != null ? t.usd_dop - meses[i + 1].usd_dop : null }))
        const faltan = filas.filter(t => t.usd_dop === null)
        const traerFaltantes = () => hacer({
          run: () => traer(), texto: r => [r.cambios.length ? plural(r.cambios.length, 'tasa actualizada', 'tasas actualizadas') : 'Las tasas ya estaban al día', r.sin_datos.length && `sin datos para ${listaMeses(r.sin_datos)}`].filter(Boolean).join('; '),
        })
        return (
          <div className="max-w-4xl">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
              <p className="min-w-0 flex-1 basis-72 text-ink-2">
                {faltan.length ? <span className="text-warn">{faltan.length === 1 ? `Falta la tasa de ${mesLargo(faltan[0].mes, true)}.` : `Faltan las tasas de ${numero(faltan.length)} meses.`} </span> : null}
                Con esto se convierte cada gasto en dólares, a la tasa de su mes. El promedio se toma de {proveedor}.
              </p>
              <Button variant={faltan.length ? 'primary' : 'secondary'} loading={haciendo} onClick={traerFaltantes}>Traer tasas</Button>
            </div>
            <DataTable label="Tasas de cambio por mes" data={filas} columns={columnas} pageSize={24} empty={<Empty title="Todavía no hay tasas">Aparecen los meses que tengan movimientos.</Empty>} />
            {editando && <Corregir t={editando} haciendo={haciendo} onClose={() => setEditando(null)} onGuardar={v => hacer({ run: () => poner(editando.mes, v), texto: `${nombreMes(editando.mes)}: ${numero(v, 2)}`, deshacer: () => devolver(editando.mes, editando), luego: () => setEditando(null) })} />}
          </div>
        )
      }}
    </Async>
  )
}

function Corregir({ t, haciendo, onClose, onGuardar }) {
  const [texto, setTexto] = useState(t.usd_dop === null ? '' : String(t.usd_dop))
  const [error, setError] = useState(null)
  const enviar = e => {
    e.preventDefault()
    const n = Number(texto)
    if (!(n >= 1 && n <= 1000)) return setError('Escribe cuántos pesos vale un dólar, por ejemplo 60.25')
    onGuardar(n)
  }
  return (
    <Dialog open onClose={onClose} title={`Tasa de ${mesLargo(t.mes, true)}`} description={t.en_usd ? `Cambia ${plural(t.en_usd, 'movimiento', 'movimientos')} en dólares de ese mes.` : 'Ese mes no tiene movimientos en dólares.'}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="tasa" loading={haciendo}>Guardar</Button></>}>
      <form id="tasa" noValidate onSubmit={enviar}>
        <Field label="RD$ por US$" error={error} className="max-w-40"><Input autoFocus inputMode="decimal" className="num" value={texto} onChange={e => { setTexto(e.target.value); setError(null) }} /></Field>
      </form>
    </Dialog>
  )
}
