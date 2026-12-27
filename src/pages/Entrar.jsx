import { useState } from 'react'
import { api } from '@/lib/api'
import { Marca } from '@/components/Layout'
import Button from '@/components/ui/Button'
import { Field, Input } from '@/components/ui/Field'

export default function Entrar({ onEntrar, vencida, configurada = true }) {
  const [error, setError] = useState(null)
  const [enviando, setEnviando] = useState(false)
  const enviar = async e => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setError(null)
    setEnviando(true)
    try {
      const r = await api('/auth/login', { body: { username: f.get('username'), password: f.get('password') } })
      onEntrar(r.username)
    } catch (err) { setError(err.message); setEnviando(false) }
  }
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center px-6 pb-24">
      <div className="-ml-3"><Marca /></div>
      <h1 className="mt-10 text-2xl">Entrar</h1>
      {vencida && <p className="mt-1.5 text-ink-2">Tu sesión venció. Entra de nuevo para seguir donde estabas.</p>}
      {!configurada && <p role="alert" className="mt-4 rounded-md bg-warn-soft px-3 py-2">El servidor no tiene usuario ni contraseña configurados. Define APP_USERNAME y APP_PASSWORD.</p>}
      <form onSubmit={enviar} className="mt-6 flex flex-col gap-4">
        <Field label="Usuario"><Input name="username" autoComplete="username" autoFocus required /></Field>
        <Field label="Contraseña" error={error}><Input name="password" type="password" autoComplete="current-password" required /></Field>
        <Button type="submit" variant="primary" loading={enviando} className="mt-2">Entrar</Button>
      </form>
    </main>
  )
}
