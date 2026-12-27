/** '1,250.50' o 'RD$1250.5' → 1250.5; vacío → null; otra cosa → NaN. */
export function leerMonto(texto) {
  const t = String(texto ?? '').replace(/RD|US|[$,\s]/gi, '')
  return t === '' ? null : Number(t)
}
export const escribirMonto = v => (v === null || v === undefined ? '' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 10 }))
