import { useLayoutEffect, useRef, useState } from 'react'

/** Marcas redondas entre min y max: 0, 50, 100… Incluye el cero si el rango lo cruza. */
export function ticks(min, max, n = 4) {
  if (max - min < n) max = min + n // sin centavos en el eje
  const bruto = (max - min) / n
  const mag = 10 ** Math.floor(Math.log10(bruto))
  const paso = [1, 2, 2.5, 5, 10].map(x => x * mag).find(x => x >= bruto) || bruto
  const out = []
  for (let v = Math.floor(min / paso) * paso; v < max + paso * 0.999; v += paso) out.push(Math.round(v * 1e6) / 1e6)
  return out
}

export const lineal = (d0, d1, r0, r1) => v => r0 + ((v - d0) / (d1 - d0 || 1)) * (r1 - r0)

/** Ancho real del contenedor, para dibujar a tamaño 1:1 sin deformar el texto. */
export function useWidth(inicial = 640) {
  const ref = useRef(null)
  const [w, setW] = useState(inicial)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const medir = () => setW(Math.max(240, Math.round(el.getBoundingClientRect().width)))
    medir()
    const ro = new ResizeObserver(medir)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}
