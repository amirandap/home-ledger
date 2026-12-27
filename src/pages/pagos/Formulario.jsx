import { useState } from 'react'
import { api } from '@/lib/api'
import { mesHoy, simbolo } from '@/lib/format'
import { useAccounts, useAction } from '@/lib/queries'
import CategoryPicker from '@/components/CategoryPicker'
import Button from '@/components/ui/Button'
import Combobox from '@/components/ui/Combobox'
import { Sheet } from '@/components/ui/Dialog'
import { Checkbox, Field, Input, Segmented, Select, Textarea } from '@/components/ui/Field'

const hoyLocal = () => `${mesHoy()}-${String(new Date().getDate()).padStart(2, '0')}`
const NUEVA = {
  nombre: '', proveedor: '', sentido: 'sale', categoria_id: null, moneda: 'DOP', monto: '', variable: false, cada: 1, unidad: 'mes', dia: '', ancla: '',
  ajustar_viernes: false, desde: '', hasta: '', automatica: false, crear_sola: true, fuera_de_agenda: false, tarjeta_id: null, notas: '',
}
const UNIDADES = [{ value: 'semana', label: 'semanas' }, { value: 'mes', label: 'meses' }, { value: 'anio', label: 'años' }]

/** Crear o editar una factura recurrente. `plantilla` null para una nueva. */
export default function Formulario({ plantilla, onClose, onCreada }) {
  const inicial = { ...NUEVA, desde: plantilla ? '' : hoyLocal(), ...Object.fromEntries(Object.entries(plantilla || {}).filter(([k, v]) => k in NUEVA && v !== null)) }
  const [v, setV] = useState(inicial)
  const [mas, setMas] = useState(false)
  const [tocado, setTocado] = useState(false)
  const { cuentas } = useAccounts()
  const poner = (k, valor) => setV(x => ({ ...x, [k]: valor }))
  const campo = k => ({ value: v[k] ?? '', onChange: e => poner(k, e.target.value) })
  const casilla = k => ({ checked: v[k], onChange: e => poner(k, e.target.checked) })

  const yaTarjeta = plantilla?.clase === 'tarjeta'
  const tarjeta = yaTarjeta || !!v.tarjeta_id
  const mensual = v.unidad === 'mes' && Number(v.cada) === 1
  const entra = v.sentido === 'entra'
  const errores = {
    nombre: !v.nombre.trim() && 'Ponle un nombre',
    monto: !tarjeta && !v.variable && !(Number(v.monto) > 0) && 'Escribe el monto, o marca que varía',
    dia: !tarjeta && mensual && !(v.dia >= 1 && v.dia <= 31) && 'Entre 1 y 31',
    ancla: !tarjeta && !mensual && !v.ancla && 'Hace falta una fecha para contar desde ahí',
    desde: !tarjeta && !v.desde && !!inicial.desde && 'Hace falta: desde ahí se crean los períodos',
    hasta: v.hasta && v.desde && v.hasta < v.desde && 'Es antes del inicio',
  }
  const error = k => (tocado && errores[k]) || undefined

  const guardar = useAction(body => api(`/facturas/plantillas${plantilla ? `/${plantilla.id}` : ''}`, { method: plantilla ? 'PUT' : 'POST', body }), {
    ok: p => (plantilla ? `${p.nombre} se guardó` : `${p.nombre} se agregó`), onSuccess: p => { onClose(); if (!plantilla) onCreada?.(p) },
  })
  const enviar = e => {
    e.preventDefault()
    setTocado(true)
    if (errores.desde || errores.hasta) setMas(true)
    if (Object.values(errores).some(Boolean)) return
    const body = { ...v, dia: mensual ? v.dia : null, ancla: mensual ? null : v.ancla, desde: v.desde || undefined, tarjeta_id: v.tarjeta_id || undefined }
    // Al editar solo va lo que cambió: el resto queda como está.
    const cambios = plantilla ? Object.fromEntries(Object.entries(body).filter(([k]) => String(v[k] ?? '') !== String(inicial[k] ?? ''))) : body
    // La repetición y su fecha se validan juntas.
    if (plantilla && ['cada', 'unidad', 'dia', 'ancla'].some(k => k in cambios)) Object.assign(cambios, { cada: body.cada, unidad: body.unidad, dia: body.dia, ancla: body.ancla })
    if (!Object.keys(cambios).length) return onClose()
    guardar.mutate(cambios)
  }

  return (
    <Sheet open onClose={onClose} title={plantilla ? `Editar ${plantilla.nombre}` : 'Nuevo pago recurrente'}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button type="submit" form="recurrente" variant="primary" loading={guardar.isPending}>{plantilla ? 'Guardar' : 'Agregar'}</Button></>}>
      <form id="recurrente" onSubmit={enviar} noValidate className="flex flex-col gap-5">
        {!yaTarjeta && <div><Segmented label="Tipo" value={v.sentido} onChange={s => poner('sentido', s)} options={[{ value: 'sale', label: 'Lo pago' }, { value: 'entra', label: 'Lo cobro' }]} /></div>}
        <Field label="Nombre" error={error('nombre')}><Input {...campo('nombre')} autoFocus={!plantilla} maxLength={120} /></Field>
        <Field label={entra ? 'Quién paga' : 'A quién se le paga'} optional hint="Como aparece en el banco: así se reconoce el movimiento."><Input {...campo('proveedor')} maxLength={120} /></Field>
        <Field label="Categoría" optional={!tarjeta}><CategoryPicker value={v.categoria_id} onChange={id => poner('categoria_id', id)} /></Field>

        {!tarjeta && <>
          <div className="flex flex-col gap-2.5">
            <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
              <Field label={v.variable ? 'Monto habitual' : 'Monto'} optional={v.variable} error={error('monto')}><Input type="number" inputMode="decimal" min="0" step="0.01" {...campo('monto')} /></Field>
              <Field label="Moneda"><Select {...campo('moneda')} options={['DOP', 'USD'].map(m => ({ value: m, label: simbolo(m) }))} /></Field>
            </div>
            <Checkbox label="El monto cambia cada vez" {...casilla('variable')} />
          </div>

          <div className="flex flex-col gap-2.5">
            <div className="grid grid-cols-[5rem_minmax(0,1fr)_minmax(0,1.2fr)] gap-3">
              <Field label="Cada"><Input type="number" min="1" max="60" {...campo('cada')} /></Field>
              <Field label="Período"><Select {...campo('unidad')} options={UNIDADES.map(u => (Number(v.cada) === 1 ? { ...u, label: { semana: 'semana', mes: 'mes', anio: 'año' }[u.value] } : u))} /></Field>
              {mensual
                ? <Field label="Día que vence" error={error('dia')}><Input type="number" min="1" max="31" {...campo('dia')} /></Field>
                : <Field label="Un vencimiento" error={error('ancla')}><Input type="date" {...campo('ancla')} /></Field>}
            </div>
            <p className="text-sm text-ink-3">{mensual ? 'En los meses más cortos se usa el último día.' : 'Los demás se cuentan desde esa fecha.'}</p>
            <Checkbox label="Si cae en fin de semana, pasarlo al viernes" {...casilla('ajustar_viernes')} />
          </div>
        </>}

        {!entra && <Checkbox label="Se debita sola" hint="Al vencer no aparece como atrasada: queda por confirmar hasta ver el cargo." {...casilla('automatica')} />}

        {!mas && <Button variant="ghost" size="sm" className="-ml-2.5 w-fit" onClick={() => setMas(true)}>Más opciones</Button>}
        {mas && <>
          {!tarjeta && <div className="grid grid-cols-2 gap-3">
            <Field label="Desde" error={error('desde')}><Input type="date" {...campo('desde')} /></Field>
            <Field label="Hasta" optional error={error('hasta')}><Input type="date" {...campo('hasta')} /></Field>
          </div>}
          {!entra && !yaTarjeta && cuentas.some(c => c.tipo === 'tarjeta') && (
            <Field label="Es el pago de una tarjeta" optional hint="El monto y la fecha llegan con cada estado de cuenta.">
              <Combobox value={v.tarjeta_id} onChange={id => poner('tarjeta_id', id)} placeholder="Elegir tarjeta" options={cuentas.filter(c => c.tipo === 'tarjeta').map(c => ({ value: c.id, label: c.nombre }))} />
            </Field>
          )}
          {!tarjeta && <Checkbox label="Crear cada período automáticamente" {...casilla('crear_sola')} />}
          <Checkbox label="No mostrar en la agenda" hint="Para lo que solo quieres llevar en el historial." {...casilla('fuera_de_agenda')} />
          <Field label="Nota" optional><Textarea {...campo('notas')} maxLength={2000} /></Field>
        </>}
      </form>
    </Sheet>
  )
}
