import { api } from '@/lib/api'
import { useAction, useCategories } from '@/lib/queries'
import Combobox from './ui/Combobox'

/** Elegir categoría o subcategoría en un solo campo, con opción de crearla. */
export default function CategoryPicker({ value, onChange, allowCreate = true, exclude, placeholder = 'Buscar categoría', ...rest }) {
  const { opciones } = useCategories()
  const crear = useAction(nombre => api('/categorias', { body: { nombre } }), { ok: c => `Categoría "${c.nombre}" creada`, onSuccess: c => onChange(c.id) })
  return (
    <Combobox value={value} onChange={onChange} options={exclude ? opciones.filter(o => o.value !== exclude) : opciones} placeholder={placeholder}
      onCreate={allowCreate ? n => crear.mutate(n) : undefined} createLabel="Crear categoría" {...rest} />
  )
}
