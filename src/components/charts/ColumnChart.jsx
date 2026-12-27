import { useId, useState } from 'react'
import { cn } from '@/lib/cn'
import { moneyShort } from '@/lib/format'
import { lineal, ticks, useWidth } from './scale'
import { Bubble } from './ChartFrame'

/** Columna con las puntas redondeadas solo del lado del dato. */
function barra(x, y0, y1, w) {
  const arriba = y1 <= y0
  const h = Math.abs(y1 - y0)
  const r = Math.min(4, w / 2, h)
  return arriba
    ? `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`
    : `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - r}V${y0}Z`
}

/**
 * Columnas por período.
 *   series    [{ key, color }]
 *   stacked   apila en vez de poner lado a lado
 *   partial   fila => true si el período está incompleto (se dibuja rayado)
 *   onSelect  (fila, i) => clic en un período; `selected` es el índice marcado
 *   line      { key, color } línea encima de las columnas (mismo eje)
 */
export default function ColumnChart({ data, series, xLabel, tip, height = 240, stacked = false, partial, onSelect, selected, line, format = moneyShort, label }) {
  const [ref, w] = useWidth()
  const [sobre, setSobre] = useState(null)
  const trama = useId().replace(/:/g, '')
  const v = (d, k) => Number(d[k]) || 0
  const topes = data.flatMap(d => (stacked ? [series.reduce((a, s) => a + Math.max(v(d, s.key), 0), 0)] : series.map(s => v(d, s.key))).concat(line ? v(d, line.key) : []))
  const marcas = ticks(Math.min(0, ...topes), Math.max(1, ...topes))
  const m = { t: 12, r: 8, b: 26, l: marcas[0] < 0 ? 84 : 74 }
  const y = lineal(marcas[0], marcas[marcas.length - 1], height - m.b, m.t)
  const banda = (w - m.l - m.r) / Math.max(data.length, 1)
  const n = stacked ? 1 : series.length
  const ancho = Math.max(2, Math.min(28, (banda * 0.68 - 2 * (n - 1)) / n))
  const total = ancho * n + 2 * (n - 1)
  const cada = Math.ceil(data.length / Math.max(2, Math.floor((w - m.l) / 46)))
  const centro = i => m.l + banda * (i + 0.5)

  return (
    <div ref={ref} className="relative">
      <svg width={w} height={height} role="img" aria-label={label} className="block" onPointerLeave={() => setSobre(null)}>
        <defs>
          {series.map((s, k) => (
            <pattern key={s.key} id={`${trama}-${k}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill={s.color} opacity="0.28" /><rect width="2.5" height="6" fill={s.color} />
            </pattern>
          ))}
        </defs>
        {marcas.map(t => (
          <g key={t}>
            <line x1={m.l} x2={w - m.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--edge)' : 'var(--grid)'} />
            <text x={m.l - 10} y={y(t)} dy="0.32em" textAnchor="end" fontSize="12" fill="var(--ink-3)" className="num">{format(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          let base = 0
          const x0 = centro(i) - total / 2
          return (
            <g key={i}>
              {(sobre === i || selected === i) && <rect x={m.l + banda * i} y={m.t} width={banda} height={height - m.t - m.b} fill="var(--sunken)" />}
              {series.map((s, k) => {
                const val = v(d, s.key)
                if (!val) return null
                const fill = partial?.(d, i) ? `url(#${trama}-${k})` : s.color
                if (!stacked) return <path key={s.key} d={barra(x0 + k * (ancho + 2), y(0), y(val), ancho)} fill={fill} />
                const y0 = y(base)
                base += Math.max(val, 0)
                return <path key={s.key} d={barra(x0, y0 - (base > val ? 1 : 0), Math.min(y(base), y0), ancho)} fill={fill} />
              })}
              {i % cada === 0 && <text x={centro(i)} y={height - 7} textAnchor="middle" fontSize="12" fontWeight={selected === i ? 700 : 400} fill={selected === i ? 'var(--ink)' : 'var(--ink-3)'}>{xLabel(d, i)}</text>}
            </g>
          )
        })}
        {line && <polyline points={data.map((d, i) => `${centro(i)},${y(v(d, line.key))}`).join(' ')} fill="none" stroke={line.color} strokeWidth="2" strokeLinejoin="round" />}
        {line && data.map((d, i) => <circle key={i} cx={centro(i)} cy={y(v(d, line.key))} r="3.5" fill={line.color} stroke="var(--page)" strokeWidth="1.5" />)}
        {data.map((d, i) => (
          <rect key={i} x={m.l + banda * i} y={0} width={banda} height={height} fill="transparent" className={cn(onSelect && 'cursor-pointer')}
            tabIndex={onSelect ? 0 : undefined} role={onSelect ? 'button' : undefined} aria-label={onSelect ? xLabel(d, i) : undefined}
            onPointerEnter={() => setSobre(i)} onFocus={() => setSobre(i)} onBlur={() => setSobre(null)} onClick={onSelect && (() => onSelect(d, i))}
            onKeyDown={onSelect && (e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(d, i) } })} />
        ))}
      </svg>
      {tip && sobre !== null && <Bubble x={centro(sobre)} width={w} top={m.t}>{tip(data[sobre], sobre)}</Bubble>}
    </div>
  )
}
