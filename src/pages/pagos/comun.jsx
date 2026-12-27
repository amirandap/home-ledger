import { CalendarCheck } from 'lucide-react'
import { api } from '@/lib/api'
import { diaNumero, diaSemana, enDias, fecha, fechaLarga, mayuscula, mesCorto, mesLargo, money, plural } from '@/lib/format'
import { useAction } from '@/lib/queries'
import { useFeedback } from '@/components/ui/Feedback'
import Button from '@/components/ui/Button'
import Status from '@/components/ui/Status'

/** '2026-12' → 'diciembre 2026'; '2026-12-18' → '18 dic 2026'; 'deposito-1' → 'Depósito 1'. */
export function nombrePeriodo(p) {
  if (/^\d{4}-\d{2}$/.test(p)) return mesLargo(p, true)
  if (/^\d{4}-\d{2}-\d{2}$/.test(p)) return fecha(p, { anio: null })
  return mayuscula(String(p).replace(/[-_]+/g, ' ').replace(/^deposito/i, 'Depósito'))
}

const SEMANAL = iso => new Intl.DateTimeFormat('es-DO', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`))

/** 'Cada mes, el día 5' · 'Cada 2 semanas, los viernes' · 'Cada año, el 8 ene' */
export function frecuencia(p) {
  if (p.clase === 'tarjeta') return 'Con cada estado de cuenta'
  const viernes = p.ajustar_viernes ? ' o el viernes antes' : ''
  if (p.unidad === 'semana') return `Cada ${p.cada === 1 ? 'semana' : `${p.cada} semanas`}${p.ancla ? `, el ${SEMANAL(p.ancla)}` : ''}`
  if (p.unidad === 'anio') return `Cada ${p.cada === 1 ? 'año' : `${p.cada} años`}${p.ancla ? `, el ${diaNumero(p.ancla)} ${mesCorto(p.ancla)}` : ''}${viernes}`
  return `Cada ${p.cada === 1 ? 'mes' : `${p.cada} meses`}${p.dia ? `, el ${p.dia}` : ''}${viernes}`
}

const ESTADOS = {
  pagada: ['good', 'Pagada', 'Cobrada'], vencida: ['bad', 'Vencida', 'Atrasada'], por_confirmar: ['wait', 'Por confirmar'], pendiente: ['wait', 'Pendiente'],
  cancelada: ['idle', 'Saltada'], superada: ['idle', 'Pasó a la siguiente'], sin_registro: ['warn', 'Sin registro'],
}
export function Estado({ p }) {
  const [tono, texto, cobro] = ESTADOS[p.estado]
  return <Status tone={tono} className="align-middle">{(p.sentido === 'entra' && cobro) || texto}{p.parcial && ', con abono'}</Status>
}

/** Fecha de una fila de la agenda: día de la semana y día del mes. */
export function Dia({ iso }) {
  return (
    <time dateTime={iso} className="flex flex-col leading-tight" title={mayuscula(fechaLarga(iso))}>
      <span className="text-xs text-ink-3">{diaSemana(iso)}</span>
      <span className="num text-base font-semibold">{diaNumero(iso)} {mesCorto(iso)}</span>
    </time>
  )
}

export const vence = p => (p.vence ? `${p.dias < 0 ? 'venció' : 'vence'} el ${fechaLarga(p.vence)}, ${enDias(p.dias)}` : null)
export const abrirFactura = p => (p.id ? `/pagos?factura=${p.id}` : `/pagos?tab=recurrentes&plantilla=${p.plantilla_id}`)
export const razones = r => r.map((x, i) => (i ? x.toLowerCase() : x)).join(' · ')
export const cuantos = n => plural(n, 'factura', 'facturas')

/** Monto con centavos solo si los tiene: esta pantalla sirve para comprobar pagos exactos. */
export const exacto = (v, moneda = 'DOP') => money(v, moneda, moneda === 'USD' || Math.round(v * 100) % 100 ? 2 : 0)
export function Exacto({ dop, usd }) {
  const partes = [(dop || !usd) && exacto(dop || 0), usd > 0 && exacto(usd, 'USD')].filter(Boolean)
  return <span className="num inline-flex flex-col items-end">{partes.map((x, i) => <span key={x} className={i ? 'text-sm text-ink-2' : undefined}>{i > 0 && '+ '}{x}</span>)}</span>
}

/** Marcar pagada con deshacer. `marcar.mutate({ id, pagada })` */
export function useMarcar() {
  const { toast } = useFeedback()
  const marcar = useAction(({ id, pagada }) => api(`/facturas/periodos/${id}/pagada`, { method: 'PUT', body: { pagada } }), {
    onSuccess: (p, v) => (v.pagada
      ? toast(`${p.nombre} quedó como ${p.sentido === 'entra' ? 'cobrada' : 'pagada'}`, { action: { label: 'Deshacer', run: () => marcar.mutate({ id: v.id, pagada: false }) } })
      : toast(`${p.nombre} volvió a pendiente`)),
  })
  return marcar
}

export function BotonPagada({ p, marcar, ...rest }) {
  return (
    <Button size="sm" icon={CalendarCheck} loading={marcar.isPending && marcar.variables?.id === p.id} onClick={() => marcar.mutate({ id: p.id, pagada: true })}
      aria-label={`Marcar ${p.nombre} como ${p.sentido === 'entra' ? 'cobrada' : 'pagada'}`} {...rest}>{p.sentido === 'entra' ? 'Cobrada' : 'Pagada'}</Button>
  )
}
