import { useRef } from 'react'
import { api } from './api'
import { useAction } from './queries'

const ACEPTA = 'application/pdf,image/jpeg,image/png,image/webp'

/** Selector de archivo escondido: `elegir(datos)` lo abre y sube lo elegido con esos datos. */
export function useSubida({ ok, onSuccess } = {}) {
  const input = useRef(null)
  const datos = useRef({})
  const subir = useAction(({ archivo, ...resto }) => {
    const f = new FormData()
    for (const [k, v] of Object.entries(resto)) if (v) f.append(k, v)
    f.append('archivo', archivo)
    return api('/documentos', { body: f })
  }, { ok, onSuccess })
  const cambio = e => { const archivo = e.target.files[0]; e.target.value = ''; if (archivo) subir.mutate({ ...datos.current, archivo }) }
  return {
    elegir: d => { datos.current = d; input.current.click() }, subiendo: subir.isPending,
    campo: <input ref={input} type="file" accept={ACEPTA} className="sr-only" tabIndex={-1} aria-hidden="true" onChange={cambio} />,
  }
}
