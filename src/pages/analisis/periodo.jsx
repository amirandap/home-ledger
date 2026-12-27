import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { fechaCorta, mayuscula, mesCorto, mesHoy, mesLargo, pct, sumarMeses } from '@/lib/format'
import { useApi } from '@/lib/queries'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import Button from '@/components/ui/Button'
import { Select } from '@/components/ui/Field'

/** Lo que se borra de la URL al cambiar de lista: niveles de detalle y posición de la tabla. */
export const SIN_DETALLE = { rubro: null, sub: null, comercio: null, ingreso: null, orden: null, dir: null, desde_fila: null }

/** Primer mes con datos y mes en curso según el servidor. */
export function useMeses() {
  const { data } = useApi('/finanzas/meses', undefined, { staleTime: 5 * 60_000 })
  const actual = data?.actual || mesHoy()
  return { actual, primero: data?.primero || sumarMeses(actual, -11) }
}

/** Un mes de la URL, o null si no es un mes: un enlace mal escrito no debe romper la pantalla. */
export function useMesUrl(clave) {
  const v = useUrlFilters().get(clave)
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(v || '') ? v : null
}

/** Período de Análisis, compartido por sus pestañas: ?desde&hasta. Sin nada, los últimos 12 meses. */
export function usePeriodo() {
  const [a, b] = [useMesUrl('desde'), useMesUrl('hasta')]
  const { actual, primero } = useMeses()
  const hasta = b || (a > actual ? a : actual)
  return { desde: a && a <= hasta ? a : sumarMeses(hasta, -11), hasta, actual, primero }
}

/** 'noviembre 2026', 'ene – nov 2026', 'dic 2025 – nov 2026' */
export function textoPeriodo(desde, hasta) {
  if (desde === hasta) return mesLargo(desde, true)
  const mismo = desde.slice(0, 4) === hasta.slice(0, 4)
  return `${mesCorto(desde)}${mismo ? '' : ` ${desde.slice(0, 4)}`} – ${mesCorto(hasta)} ${hasta.slice(0, 4)}`
}

/** Con qué se compara: el período anterior, hasta el mismo día si el actual no ha terminado. */
export function textoAnterior(p) {
  if (!p) return null
  if (p.dia >= 31) return textoPeriodo(p.desde, p.hasta)
  return `${fechaCorta(`${p.desde}-01`)} – ${fechaCorta(`${p.hasta}-${String(p.dia).padStart(2, '0')}`)}`
}

/** Una parte del total: lo que no llega a 1% no es cero. */
export const parte = v => (v > 0 && v < 1 ? 'menos de 1%' : pct(v))

const opcionesMes = (desde, hasta) => {
  const out = []
  for (let m = hasta; m >= desde && out.length < 240; m = sumarMeses(m, -1)) out.push({ value: m, label: mayuscula(mesLargo(m, true)) })
  return out
}

export function PeriodoPicker({ periodo: { desde, hasta, actual, primero } }) {
  const { patch } = useUrlFilters()
  const [aMedida, setAMedida] = useState(false)
  const y = actual.slice(0, 4)
  const atajos = [
    { value: '12', label: 'Últimos 12 meses', de: sumarMeses(actual, -11), a: actual },
    { value: '6', label: 'Últimos 6 meses', de: sumarMeses(actual, -5), a: actual },
    { value: '3', label: 'Últimos 3 meses', de: sumarMeses(actual, -2), a: actual },
    { value: 'mes', label: 'Este mes', de: actual, a: actual },
    { value: 'pasado', label: 'Mes pasado', de: sumarMeses(actual, -1), a: sumarMeses(actual, -1) },
    { value: 'anio', label: 'Este año', de: `${y}-01`, a: actual },
    { value: 'anio-pasado', label: 'Año pasado', de: `${y - 1}-01`, a: `${y - 1}-12` },
    { value: 'todo', label: 'Todo', de: primero, a: actual },
  ]
  const atajo = aMedida ? null : atajos.find(a => a.de === desde && a.a === hasta)
  const poner = (de, a) => patch({ ...SIN_DETALLE, rubro: undefined, desde: de, hasta: a })
  const elegir = v => {
    setAMedida(v === 'medida')
    const a = atajos.find(x => x.value === v)
    if (a) poner(...(v === '12' ? [null, null] : [a.de, a.a]))
  }
  const limiteInferior = desde < primero ? desde : primero
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select size="sm" aria-label="Período" className="w-44" value={atajo?.value || 'medida'} onChange={e => elegir(e.target.value)} options={[...atajos, { value: 'medida', label: 'A medida' }]} />
      {!atajo && (
        <span className="flex items-center gap-2 text-sm text-ink-2">
          <Select size="sm" aria-label="Desde" className="w-40" value={desde} onChange={e => poner(e.target.value, e.target.value > hasta ? e.target.value : hasta)} options={opcionesMes(limiteInferior, actual)} />
          a
          <Select size="sm" aria-label="Hasta" className="w-40" value={hasta} onChange={e => poner(e.target.value < desde ? e.target.value : desde, e.target.value)} options={opcionesMes(limiteInferior, hasta > actual ? hasta : actual)} />
        </span>
      )}
    </div>
  )
}

/** Mes anterior, elegir uno y mes siguiente. Vive en ?mes=. */
export function MesNav({ mes, primero, ultimo }) {
  const { buildTo, patch } = useUrlFilters()
  const ir = m => ({ ...SIN_DETALLE, mes: m })
  const paso = (n, Icono, nombre) => {
    const m = sumarMeses(mes, n)
    const hay = m >= primero && m <= ultimo
    return <Button size="sm" icon={Icono} aria-label={nombre} disabled={!hay} to={hay ? buildTo(ir(m)) : undefined} />
  }
  return (
    <div className="flex items-center gap-1.5">
      {paso(-1, ChevronLeft, 'Mes anterior')}
      <Select size="sm" aria-label="Mes" className="w-40" value={mes} onChange={e => patch(ir(e.target.value))} options={opcionesMes(mes < primero ? mes : primero, mes > ultimo ? mes : ultimo)} />
      {paso(1, ChevronRight, 'Mes siguiente')}
    </div>
  )
}
