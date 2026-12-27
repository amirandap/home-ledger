import { useId, useState } from 'react'
import { cn } from '@/lib/cn'
import { moneyShort } from '@/lib/format'
import { lineal, ticks, useWidth } from './scale'
import { Bubble } from './ChartFrame'

/**
 * Líneas sobre un eje X de posiciones iguales (días, meses).
 *
 *   data       filas; series[].key es la columna. Un null corta la línea.
 *   series     [{ key, color, dash?, step?, area?, width? }]  step: el valor se
 *              mantiene hasta el siguiente cambio (saldos)
 *   xLabel     (fila, i) => texto del eje
 *   xTicks     índices que llevan rótulo; por defecto se reparten solos
 *   tip        fila => contenido del globo
 *   notes      [{ index, value, text, tone, below }]  puntos rotulados en el gráfico
 *   floor      línea horizontal de referencia { value, label }
 */
export default function LineChart({ data, series, xLabel, xTicks, tip, notes = [], floor, height = 240, format = moneyShort, label, zero = true }) {
  const [ref, w] = useWidth()
  const [sobre, setSobre] = useState(null)
  const grad = useId()
  const valores = series.flatMap(s => data.map(d => d[s.key])).filter(v => v !== null && v !== undefined)
  if (floor) valores.push(floor.value)
  if (!valores.length) return null
  const marcas = ticks(zero ? Math.min(0, ...valores) : Math.min(...valores), Math.max(...valores, zero ? 0 : -Infinity))
  const m = { t: 14, r: 12, b: 26, l: marcas[0] < 0 ? 84 : 74 }
  const x = lineal(0, Math.max(data.length - 1, 1), m.l, w - m.r)
  const y = lineal(marcas[0], marcas[marcas.length - 1], height - m.b, m.t)

  // Rótulos del eje: siempre el primero y el último; los del medio, si caben.
  const cada = Math.ceil(data.length / Math.max(2, Math.floor((w - m.l) / 76)))
  const ultimo = data.length - 1
  const conRotulo = (xTicks || data.map((_, i) => i).filter(i => i % cada === 0 || i === ultimo)).reduce((lista, i) => {
    if (lista.length && x(i) - x(lista[lista.length - 1]) < 60) return i === ultimo && lista.length > 1 ? [...lista.slice(0, -1), i] : lista
    return [...lista, i]
  }, [])

  // El rótulo de la referencia va en el extremo donde la línea le queda más lejos.
  const lejos = i => Math.abs((data[i][series[0].key] ?? 0) - (floor?.value ?? 0))
  const pisoALaDerecha = lejos(ultimo) > lejos(0)

  const trazo = s => {
    let d = ''
    let previo = null
    data.forEach((f, i) => {
      const v = f[s.key]
      if (v === null || v === undefined) { previo = null; return }
      d += previo === null ? `M${x(i)},${y(v)}` : s.step ? `H${x(i)}V${y(v)}` : `L${x(i)},${y(v)}`
      previo = v
    })
    return d
  }
  const mover = e => {
    const r = e.currentTarget.getBoundingClientRect()
    const i = Math.round(((e.clientX - r.left - m.l) / (w - m.l - m.r)) * (data.length - 1))
    setSobre(Math.max(0, Math.min(data.length - 1, i)))
  }
  const tecla = e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    setSobre(i => Math.max(0, Math.min(data.length - 1, (i ?? 0) + (e.key === 'ArrowRight' ? 1 : -1))))
  }

  return (
    <div ref={ref} className="relative">
      <svg width={w} height={height} role="img" aria-label={label} tabIndex={tip ? 0 : undefined} className="block touch-pan-y"
        onPointerMove={tip && mover} onPointerDown={tip && mover} onPointerLeave={() => setSobre(null)} onKeyDown={tip && tecla} onBlur={() => setSobre(null)}>
        <defs style={{ color: series.find(s => s.area)?.color }}>
          <linearGradient id={grad} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="currentColor" stopOpacity="0.16" /><stop offset="1" stopColor="currentColor" stopOpacity="0.02" /></linearGradient>
        </defs>
        {marcas.map(v => (
          <g key={v}>
            <line x1={m.l} x2={w - m.r} y1={y(v)} y2={y(v)} stroke={v === 0 && marcas[0] < 0 ? 'var(--edge)' : 'var(--grid)'} />
            <text x={m.l - 10} y={y(v)} dy="0.32em" textAnchor="end" fontSize="12" fill="var(--ink-3)" className="num">{format(v)}</text>
          </g>
        ))}
        {conRotulo.map(i => <text key={i} x={x(i)} y={height - 6} textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'} fontSize="12" fill="var(--ink-3)">{xLabel(data[i], i)}</text>)}
        {series.map(s => (
          <g key={s.key} style={{ color: s.color }}>
            {s.area && <path d={`${trazo(s)}V${y(Math.max(marcas[0], 0))}H${x(0)}Z`} fill={`url(#${grad})`} />}
            <path d={trazo(s)} fill="none" stroke={s.color} strokeWidth={s.width || 2} strokeDasharray={s.dash} strokeLinejoin="round" strokeLinecap="round" />
          </g>
        ))}
        {floor && (
          <g>
            <line x1={m.l} x2={w - m.r} y1={y(floor.value)} y2={y(floor.value)} stroke="var(--bad)" strokeDasharray="4 4" />
            <text x={pisoALaDerecha ? w - m.r : m.l + 4} y={y(floor.value) - 7} textAnchor={pisoALaDerecha ? 'end' : 'start'} fontSize="12" fill="var(--bad)" stroke="var(--page)" strokeWidth="4" paintOrder="stroke">{floor.label}</text>
          </g>
        )}
        {notes.map((n, k) => {
          const px = x(n.index)
          const py = y(n.value)
          const der = px > w * 0.72
          const izq = px < m.l + 60
          const abajo = n.below ? py < height - m.b - 26 : py < m.t + 22
          return (
            <g key={k}>
              <circle cx={px} cy={py} r="5" fill={n.tone === 'bad' ? 'var(--bad)' : n.color || 'var(--accent)'} stroke="var(--page)" strokeWidth="2" />
              <text x={px} y={abajo ? py + 22 : py - 13} textAnchor={der ? 'end' : izq ? 'start' : 'middle'} fontSize="13" fontWeight="600" fill="var(--ink)" stroke="var(--page)" strokeWidth="4" paintOrder="stroke">{n.text}</text>
            </g>
          )
        })}
        {sobre !== null && (
          <g pointerEvents="none">
            <line x1={x(sobre)} x2={x(sobre)} y1={m.t} y2={height - m.b} stroke="var(--edge)" />
            {series.map(s => data[sobre][s.key] != null && <circle key={s.key} cx={x(sobre)} cy={y(data[sobre][s.key])} r="4.5" fill={s.color} stroke="var(--page)" strokeWidth="2" />)}
          </g>
        )}
      </svg>
      {tip && sobre !== null && <Bubble x={x(sobre)} width={w} top={m.t}>{tip(data[sobre], sobre)}</Bubble>}
    </div>
  )
}

/** Línea mínima sin ejes para una celda de tabla. El dato exacto va al lado. */
export function Sparkline({ values, width = 96, height = 24, color = 'var(--ink-3)', className }) {
  const max = Math.max(...values, 1)
  const x = lineal(0, Math.max(values.length - 1, 1), 2, width - 4)
  const y = lineal(0, max, height - 3, 3)
  const ult = values.length - 1
  return (
    <svg width={width} height={height} aria-hidden className={cn('block', className)}>
      <polyline points={values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx={x(ult)} cy={y(values[ult])} r="2.5" fill="var(--accent)" />
    </svg>
  )
}
