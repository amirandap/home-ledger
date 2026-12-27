// Los filtros y pestañas viven en la URL, no en estado local: así funcionan
// atrás/adelante, recargar y compartir el link. Ver FilterBreadcrumb.

import { useCallback, useMemo } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'

const isEmpty = v => v === null || v === undefined || v === ''

/** Aplica un patch (clave → valor, `null` borra) sobre un URLSearchParams. */
function applyPatch(base, changes) {
  const next = new URLSearchParams(base)
  for (const [key, value] of Object.entries(changes)) {
    if (isEmpty(value)) next.delete(key)
    else next.set(key, String(value))
  }
  return next
}

/**
 * Lee y escribe filtros en el query string de la URL actual.
 *
 * @returns {{
 *   params: URLSearchParams,
 *   get: (key: string, fallback?: any) => any,
 *   patch: (changes: object, opts?: { replace?: boolean }) => void,
 *   buildTo: (changes: object) => string,
 * }}
 */
export function useUrlFilters() {
  const { pathname } = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()

  const get = useCallback(
    (key, fallback = null) => searchParams.get(key) ?? fallback,
    [searchParams],
  )

  const patch = useCallback(
    (changes, { replace = false } = {}) => {
      // Se parte de la URL real y no de la del último dibujo: dos cambios seguidos
      // (salir de un campo y tocar otro en el teléfono) se pisarían.
      setSearchParams(applyPatch(window.location.search, changes), { replace })
    },
    [setSearchParams],
  )

  /** Ruta absoluta (`/flujo?mes=2026-08`) con el patch aplicado — para `<Link to>`. */
  const buildTo = useCallback(
    changes => {
      const qs = applyPatch(searchParams, changes).toString()
      return qs ? `${pathname}?${qs}` : pathname
    },
    [pathname, searchParams],
  )

  return useMemo(() => ({ params: searchParams, get, patch, buildTo }), [searchParams, get, patch, buildTo])
}

export default useUrlFilters
