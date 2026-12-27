import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { fecha as fechaTexto, money, plural } from '@/lib/format'
import { useAction, useApi } from '@/lib/queries'
import Button from '@/components/ui/Button'
import { Sheet } from '@/components/ui/Dialog'
import { ErrorState } from '@/components/ui/Feedback'
import { Field, Input } from '@/components/ui/Field'
import { leerMonto } from './monto'

/**
 * Registrar o corregir el saldo de una cuenta de banco. Es lo que hace que Inicio
 * funcione, así que muestra la cuenta completa antes de guardar.
 */
export default function SaldoSheet({ cuenta, onClose }) {
  const saldos = useApi('/cuentas/saldos')
  const hoy = saldos.data?.hoy
  const [monto, setMonto] = useState('')
  const [dia, setDia] = useState(null)
  const fecha = dia ?? hoy ?? ''
  const valor = leerMonto(monto)
  const listo = Number.isFinite(valor) && valor !== null && !!fecha && fecha <= hoy

  const [consulta, setConsulta] = useState(null)
  useEffect(() => {
    const t = setTimeout(() => setConsulta(listo ? { monto: valor, fecha } : null), 250)
    return () => clearTimeout(t)
  }, [listo, valor, fecha])
  const previa = useApi(`/cuentas/${cuenta.id}/saldo`, consulta, { enabled: !!consulta, placeholderData: p => p, retry: false })

  const cerrarCon = texto => ({ ok: texto, onSuccess: onClose })
  const guardar = useAction(() => api(`/cuentas/${cuenta.id}/saldo`, { method: 'PUT', body: { monto: valor, fecha } }), cerrarCon(d => `${cuenta.nombre} ya cuenta en Inicio con ${money(d.saldo[cuenta.moneda], cuenta.moneda, 2)}`))
  const quitar = useAction(() => api(`/cuentas/${cuenta.id}/saldo`, { method: 'PUT', body: { monto: null } }), cerrarCon(`${cuenta.nombre} dejó de contar en Inicio`))
  const actual = saldos.data?.cuentas.find(c => c.id === cuenta.id)

  return (
    <Sheet open onClose={onClose} title={`Saldo de ${cuenta.nombre}`} description="Escribe un saldo que conozcas. Desde ese día la app suma y resta sola."
      footer={<>
        {actual?.confiable && <Button variant="ghost" className="mr-auto -ml-3" loading={quitar.isPending} onClick={() => quitar.mutate()}>Quitar saldo</Button>}
        <Button onClick={onClose}>Cancelar</Button>
        <Button variant="primary" type="submit" form="saldo" disabled={!listo} loading={guardar.isPending}>Guardar</Button>
      </>}>
      <form id="saldo" className="flex flex-col gap-5" onSubmit={e => { e.preventDefault(); if (listo) guardar.mutate() }}>
        <div className="grid grid-cols-2 gap-4">
          <Field label={`Cuánto había (${cuenta.moneda === 'USD' ? 'US$' : 'RD$'})`} error={monto && !Number.isFinite(valor) ? 'Escribe solo el número' : null}>
            <Input value={monto} onChange={e => setMonto(e.target.value)} inputMode="decimal" className="num" autoComplete="off" autoFocus />
          </Field>
          <Field label="Al terminar el día" error={fecha > hoy ? 'No puede ser futura' : null}><Input type="date" value={fecha} max={hoy} onChange={e => setDia(e.target.value)} /></Field>
        </div>
        <p className="-mt-2 text-sm text-ink-3">{fecha === hoy ? 'Lo que ves ahora mismo en la app de tu banco.' : 'Por ejemplo, el balance final de un estado de cuenta y su fecha de corte.'}</p>
        {previa.isError ? <ErrorState error={previa.error} /> : consulta && previa.data && <Efecto cuenta={cuenta} previa={previa.data} monto={consulta.monto} fecha={consulta.fecha} hoy={hoy} total={saldos.data.total} />}
      </form>
    </Sheet>
  )
}

function Efecto({ cuenta, previa: { antes, despues: d }, monto, fecha, hoy, total }) {
  const m = cuenta.moneda
  const antesContaba = antes.confiable && cuenta.activa ? antes.saldo[m] : 0
  const linea = (texto, v, fuerte) => (
    <div className={fuerte ? 'flex justify-between gap-4 border-t border-ink/40 pt-2 font-semibold' : 'flex justify-between gap-4'}><dt className={fuerte ? '' : 'text-ink-2'}>{texto}</dt><dd className="num">{money(v, m, 2)}</dd></div>
  )
  return (
    <section aria-label="Cómo queda" aria-live="polite">
      <dl className="flex flex-col gap-2 border-t-2 border-ink pt-3">
        {fecha !== hoy && <>
          {linea(`Al terminar el ${fechaTexto(fecha)}`, monto)}
          {linea(`${plural(d.n_movimientos, 'movimiento', 'movimientos')} desde entonces`, d.movido[m])}
          {d.n_avisos > 0 && linea(`${plural(d.n_avisos, 'aviso', 'avisos')} por confirmar`, d.por_confirmar[m])}
        </>}
        {linea('Saldo de hoy', d.saldo[m], fecha !== hoy)}
      </dl>
      <p className="mt-3 text-sm text-ink-2">
        {antes.confiable && Math.abs(d.saldo[m] - antes.saldo[m]) >= 0.01 && <>Ahora la app muestra {money(antes.saldo[m], m, 2)}: {money(Math.abs(d.saldo[m] - antes.saldo[m]), m, 2)} {d.saldo[m] > antes.saldo[m] ? 'menos' : 'más'}. </>}
        {cuenta.activa && <>En Inicio, lo que tienes en el banco pasa de {money(total[m], m, m === 'USD' ? 2 : 0)} a <b className="num font-semibold text-ink">{money(total[m] - antesContaba + d.saldo[m], m, m === 'USD' ? 2 : 0)}</b>.</>}
      </p>
    </section>
  )
}
