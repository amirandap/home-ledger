/** Tema: 'auto' sigue al sistema; 'light' y 'dark' lo fijan. */
const CLAVE = 'home-ledger.theme'

export function leerTema() {
  try { return localStorage.getItem(CLAVE) || 'auto' } catch { return 'auto' }
}
export function aplicarTema(tema = leerTema()) {
  if (tema === 'auto') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = tema
}
export function guardarTema(tema) {
  try { localStorage.setItem(CLAVE, tema) } catch { /* modo privado: vale solo para esta visita */ }
  aplicarTema(tema)
}
