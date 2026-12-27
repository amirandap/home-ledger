import { useEffect, useRef, useState } from 'react'
import { Search, SlidersHorizontal, X } from 'lucide-react'
import Button from '@/components/ui/Button'
import Combobox from '@/components/ui/Combobox'
import { Sheet } from '@/components/ui/Dialog'
import { Checkbox, Field, Input, Segmented, Select } from '@/components/ui/Field'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import { cn } from '@/lib/cn'
import { mesHoy, money, sumarMeses, TIPOS } from '@/lib/format'
import { useAccounts, useCategories } from '@/lib/queries'

/** Filtros que entiende GET /api/movimientos. `periodo=todo` es solo de la URL: quita el período por defecto. */
const CLAVES = ['q', 'desde', 'hasta', 'cuenta', 'terminal', 'categoria', 'tipo', 'signo', 'min', 'max', 'comercio', 'concepto', 'archivo']
const ESPERA_BUSQUEDA_MS = 300

const PERIODOS = () => {
  const m = mesHoy()
  return [
    { value: 'mes', label: 'Este mes', desde: m, hasta: m },
    { value: 'pasado', label: 'Mes pasado', desde: sumarMeses(m, -1), hasta: sumarMeses(m, -1) },
    { value: 'tres', label: 'Últimos 3 meses', desde: sumarMeses(m, -2), hasta: m },
    { value: 'anio', label: 'Este año', desde: `${m.slice(0, 4)}-01`, hasta: m },
    { value: 'todo', label: 'Todo el historial' },
  ]
}
const POR_DEFECTO = 'tres'

/**
 * Filtros de la lista según la URL. Sin ninguno, los últimos tres meses; en
 * cuanto hay uno (un enlace a un comercio, por ejemplo) el período es el que diga
 * la URL, y si no dice, todo. Al cambiar un filtro el período visible se escribe
 * en la URL para que la lista no salte.
 */
export function useFiltros() {
  const { get, patch } = useUrlFilters()
  const f = Object.fromEntries(CLAVES.map(k => [k, get(k)]).filter(([, v]) => v))
  const activos = Object.keys(f).filter(k => k !== 'desde' && k !== 'hasta')
  const inicial = {}
  if (!Object.keys(f).length && get('periodo') !== 'todo') {
    const { desde, hasta } = PERIODOS().find(p => p.value === POR_DEFECTO)
    Object.assign(inicial, { desde, hasta })
    Object.assign(f, inicial)
  }
  const avisos = get('avisos') === '1'
  const cambiar = (cambios, opciones) => {
    const { desde, hasta } = { ...f, ...cambios }
    patch({ ...inicial, ...cambios, periodo: desde || hasta ? null : 'todo', desde_fila: null }, opciones)
  }
  const limpiar = () => patch({ ...Object.fromEntries(CLAVES.map(k => [k, null])), avisos: null, periodo: null, desde_fila: null })
  return { f, activos, avisos, cambiar, limpiar, params: { ...f, avisos: avisos ? 1 : null } }
}

export function BarraFiltros({ filtros }) {
  const { f, avisos, cambiar } = filtros
  const [abierto, setAbierto] = useState(false)
  const enPanel = ['cuenta', 'categoria', 'tipo', 'signo', 'min', 'max'].filter(k => f[k]).length
  return (
    <div className="mb-3 flex flex-col gap-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 md:grid-cols-[minmax(13rem,1.6fr)_minmax(0,1fr)_auto] xl:grid-cols-[minmax(13rem,1.6fr)_repeat(4,minmax(0,1fr))_auto]">
        <Busqueda valor={f.q || ''} onChange={q => cambiar({ q: q || null }, { replace: true })} />
        <Periodo f={f} cambiar={cambiar} />
        <div className="hidden xl:contents"><Campos f={f} cambiar={cambiar} /></div>
        <Button icon={SlidersHorizontal} className="order-2 md:order-none" onClick={() => setAbierto(true)}>
          <span className="xl:hidden">Filtros{enPanel > 0 && ` (${enPanel})`}</span><span className="hidden xl:inline">Más</span>
        </Button>
      </div>
      <Sheet open={abierto} onClose={() => setAbierto(false)} title="Filtros" footer={<Button variant="primary" onClick={() => setAbierto(false)}>Ver resultados</Button>}>
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-5 xl:hidden"><Campos f={f} cambiar={cambiar} etiquetas /></div>
          <Montos f={f} cambiar={cambiar} />
          <Checkbox label="Incluir avisos sin confirmar" hint="Lo que el banco avisó y todavía no sale en un estado de cuenta." checked={avisos} onChange={e => cambiar({ avisos: e.target.checked ? 1 : null })} />
        </div>
      </Sheet>
      <Chips filtros={filtros} />
    </div>
  )
}

function Busqueda({ valor, onChange }) {
  const [texto, setTexto] = useState(valor)
  const enviado = useRef(valor)
  const enviar = useRef(onChange)
  enviar.current = onChange
  // Si la URL cambia por otro lado (atrás, quitar filtros) manda la URL.
  useEffect(() => { if (valor !== enviado.current) { enviado.current = valor; setTexto(valor) } }, [valor])
  useEffect(() => {
    const t = texto.trim()
    if (t === enviado.current) return undefined
    const id = setTimeout(() => { enviado.current = t; enviar.current(t) }, ESPERA_BUSQUEDA_MS)
    return () => clearTimeout(id)
  }, [texto])
  return (
    <span className="relative col-span-2 md:col-span-1">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
      <Input type="search" aria-label="Buscar por concepto o monto" placeholder="Concepto o monto" maxLength={120} value={texto} onChange={e => setTexto(e.target.value)} className="pl-9" />
    </span>
  )
}

function Periodo({ f, cambiar }) {
  const periodos = PERIODOS()
  const actual = periodos.find(p => (p.desde || null) === (f.desde || null) && (p.hasta || null) === (f.hasta || null))?.value || 'medida'
  const [aMedida, setAMedida] = useState(false)
  const verFechas = aMedida || actual === 'medida'
  const elegir = v => {
    setAMedida(v === 'medida')
    if (v !== 'medida') { const { desde = null, hasta = null } = periodos.find(p => p.value === v); cambiar({ desde, hasta }) }
  }
  // Un mes suelto ('2026-10') se muestra como su primer o último día.
  const dia = (v, fin) => (!v || v.length > 7 ? v || '' : fin ? new Date(Date.UTC(+v.slice(0, 4), +v.slice(5, 7), 0)).toISOString().slice(0, 10) : `${v}-01`)
  return (
    <>
      <Select aria-label="Período" value={verFechas ? 'medida' : actual} onChange={e => elegir(e.target.value)} options={[...periodos, { value: 'medida', label: 'A medida' }]} className="order-1 md:order-none" />
      {verFechas && (
        <div className="order-3 col-span-full flex items-center gap-2 md:order-last">
          <Input type="date" aria-label="Desde" className="sm:w-44" value={dia(f.desde)} max={dia(f.hasta, true) || undefined} onChange={e => cambiar({ desde: e.target.value || null })} />
          <span className="text-ink-3">a</span>
          <Input type="date" aria-label="Hasta" className="sm:w-44" value={dia(f.hasta, true)} min={dia(f.desde) || undefined} onChange={e => cambiar({ hasta: e.target.value || null })} />
        </div>
      )}
    </>
  )
}

const TIPOS_FILTRO = [{ value: '', label: 'Todos los tipos' }, { value: 'gasto', label: 'Gasto' }, { value: 'ingreso,nomina', label: 'Ingresos y nómina' }, { value: 'ingreso', label: 'Ingreso' }, { value: 'nomina', label: 'Nómina' }, { value: 'transferencia', label: 'Transferencia' }, { value: 'ninguno', label: 'Sin tipo' }]

function Campos({ f, cambiar, etiquetas }) {
  const { opciones: categorias } = useCategories()
  const { opciones: cuentas } = useAccounts()
  const campos = [
    ['Cuenta', <Combobox key="c" aria-label="Cuenta" value={Number(f.cuenta) || null} options={cuentas} placeholder="Todas las cuentas" onChange={v => cambiar({ cuenta: v })} />],
    ['Categoría', <Combobox key="g" aria-label="Categoría" value={f.categoria === 'ninguna' ? 'ninguna' : Number(f.categoria) || null} options={[{ value: 'ninguna', label: 'Sin categoría' }, ...categorias]} placeholder="Todas las categorías" onChange={v => cambiar({ categoria: v })} />],
    ['Tipo', <Select key="t" aria-label="Tipo" value={f.tipo || ''} onChange={e => cambiar({ tipo: e.target.value || null })} options={f.tipo && !TIPOS_FILTRO.some(t => t.value === f.tipo) ? [...TIPOS_FILTRO, { value: f.tipo, label: nombreTipo(f.tipo) }] : TIPOS_FILTRO} />],
  ]
  return campos.map(([nombre, control]) => (etiquetas ? <Field key={nombre} label={nombre}>{control}</Field> : <div key={nombre} className="min-w-0">{control}</div>))
}

function Montos({ f, cambiar }) {
  const campo = (k, nombre) => (
    <Field label={nombre} className="flex-1">
      <Input key={f[k] || ''} type="number" min="0" step="any" inputMode="decimal" defaultValue={f[k] || ''} onBlur={e => { if (e.target.value !== (f[k] || '')) cambiar({ [k]: e.target.value || null }) }}
        onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }} />
    </Field>
  )
  return (
    <>
      <div className="flex gap-3">{campo('min', 'Monto desde')}{campo('max', 'hasta')}</div>
      <Field label="Sentido">
        <Segmented label="Sentido" value={f.signo || ''} onChange={v => cambiar({ signo: v || null })} options={[{ value: '', label: 'Todo' }, { value: 'sale', label: 'Sale' }, { value: 'entra', label: 'Entra' }]} />
      </Field>
    </>
  )
}

const nombreTipo = v => v.split(',').map(t => TIPOS[t] || 'Sin tipo').join(' o ').replace(/ O /g, ' o ')

/** Lo que está filtrando, cada cosa con su botón para quitarla. En pantallas anchas, solo lo que no tiene un campo a la vista. */
function Chips({ filtros: { f, activos, avisos, cambiar, limpiar } }) {
  const { nombre: categoria } = useCategories()
  const { cuentas } = useAccounts()
  const TEXTO = {
    cuenta: v => cuentas.find(c => c.id === Number(v))?.nombre || 'Una cuenta', categoria: v => (v === 'ninguna' ? 'Sin categoría' : categoria(v) || 'Una categoría'), tipo: nombreTipo,
    terminal: v => `Terminal ${v}`, signo: v => (v === 'entra' ? 'Entra' : 'Sale'), min: v => `Desde ${money(v)}`, max: v => `Hasta ${money(v)}`, comercio: v => v, concepto: v => `“${v}”`, archivo: v => `Estado de cuenta n.º ${v}`,
  }
  const chips = activos.filter(k => TEXTO[k]).map(k => ({ k, texto: TEXTO[k](f[k]), conCampo: ['cuenta', 'categoria', 'tipo'].includes(k) }))
  if (avisos) chips.push({ k: 'avisos', texto: 'Con avisos sin confirmar' })
  if (!chips.length) return null
  const soloEnCampos = chips.every(c => c.conCampo)
  return (
    <ul aria-label="Filtros activos" className={cn('flex flex-wrap items-center gap-2', soloEnCampos && 'xl:hidden')}>
      {chips.map(c => (
        <li key={c.k} className={cn('min-w-0', c.conCampo && 'xl:hidden')}>
          <button type="button" onClick={() => cambiar({ [c.k]: null })} aria-label={`Quitar filtro: ${c.texto}`} className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-full bg-accent-soft pr-2 pl-3 text-sm font-medium text-accent hover:brightness-95">
            <span className="truncate">{c.texto}</span><X className="size-3.5 shrink-0" aria-hidden />
          </button>
        </li>
      ))}
      {chips.length > 1 && <li><button type="button" onClick={limpiar} className="link text-sm">Quitar todos</button></li>}
    </ul>
  )
}
