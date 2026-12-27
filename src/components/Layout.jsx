import { useEffect, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { CalendarClock, ChartLine, Ellipsis, House, Landmark, ListOrdered, LogOut, Monitor, Moon, Settings2, Sun, Target } from 'lucide-react'
import { cn } from '@/lib/cn'
import { guardarTema, leerTema } from '@/lib/theme'
import { Sheet } from './ui/Dialog'

const NAV = [
  { to: '/', label: 'Inicio', icon: House },
  { to: '/movimientos', label: 'Movimientos', icon: ListOrdered },
  { to: '/pagos', label: 'Pagos', icon: CalendarClock },
  { to: '/cuentas', label: 'Cuentas', icon: Landmark },
  { to: '/analisis', label: 'Análisis', icon: ChartLine },
  { to: '/presupuesto', label: 'Presupuesto', icon: Target },
  { to: '/sistema', label: 'Sistema', icon: Settings2 },
]
const EN_BARRA = ['/', '/movimientos', '/pagos', '/analisis']
const TEMAS = [['auto', 'Automático', Monitor], ['light', 'Claro', Sun], ['dark', 'Oscuro', Moon]]

export default function Layout({ children, onSalir }) {
  const { pathname } = useLocation()
  const [mas, setMas] = useState(false)
  useEffect(() => { setMas(false); window.scrollTo(0, 0) }, [pathname])

  return (
    <div className="md:grid md:grid-cols-[13rem_minmax(0,1fr)]">
      <a href="#contenido" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-page focus:p-2">Saltar al contenido</a>

      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-rule px-3 py-5 md:flex">
        <Marca />
        <nav aria-label="Principal" className="mt-7 flex-1">
          <ul className="flex flex-col gap-0.5">{NAV.map(n => <li key={n.to}><Enlace {...n} /></li>)}</ul>
        </nav>
        <Tema />
        <button type="button" onClick={onSalir} className="mt-2 flex items-center gap-3 rounded-md px-3 py-2 text-ink-2 hover:bg-sunken hover:text-ink"><LogOut className="size-4.5" aria-hidden />Salir</button>
      </aside>

      <main id="contenido" className="mx-auto w-full max-w-[1240px] min-w-0 px-4 pt-6 pb-28 md:px-10 md:pt-9 md:pb-16">{children}</main>

      <nav aria-label="Principal" className="fixed inset-x-0 bottom-0 z-30 border-t border-rule bg-page pb-[env(safe-area-inset-bottom)] md:hidden">
        <ul className="grid grid-cols-5">
          {NAV.filter(n => EN_BARRA.includes(n.to)).map(n => (
            <li key={n.to}>
              <NavLink to={n.to} end={n.to === '/'} className={({ isActive }) => cn('flex flex-col items-center gap-1 py-2.5 text-xs font-medium', isActive ? 'text-accent' : 'text-ink-2')}><n.icon className="size-5" aria-hidden />{n.label}</NavLink>
            </li>
          ))}
          <li><button type="button" onClick={() => setMas(true)} className={cn('flex w-full flex-col items-center gap-1 py-2.5 text-xs font-medium', NAV.some(n => !EN_BARRA.includes(n.to) && pathname.startsWith(n.to)) ? 'text-accent' : 'text-ink-2')}><Ellipsis className="size-5" aria-hidden />Más</button></li>
        </ul>
      </nav>
      <Sheet open={mas} onClose={() => setMas(false)} title="Más">
        <ul className="-mx-3 flex flex-col gap-0.5">{NAV.filter(n => !EN_BARRA.includes(n.to)).map(n => <li key={n.to}><Enlace {...n} /></li>)}</ul>
        <div className="mt-5 border-t border-rule pt-4"><Tema /></div>
        <button type="button" onClick={onSalir} className="mt-3 -ml-3 flex items-center gap-3 rounded-md px-3 py-2.5 text-ink-2"><LogOut className="size-4.5" aria-hidden />Salir</button>
      </Sheet>
    </div>
  )
}

export function Marca() {
  return (
    <Link to="/" className="flex items-center gap-2.5 px-3 text-lg font-bold tracking-tight">
      <svg viewBox="0 0 32 32" className="size-6" aria-hidden><rect width="32" height="32" rx="7" fill="var(--accent)" /><path d="M6 11h8v6h6v5h6" fill="none" stroke="var(--accent-ink)" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      Home Ledger
    </Link>
  )
}

function Enlace({ to, label, icon: Icono }) {
  return (
    <NavLink to={to} end={to === '/'} className={({ isActive }) => cn('flex items-center gap-3 rounded-md px-3 py-2 font-medium', isActive ? 'bg-accent-soft text-accent' : 'text-ink-2 hover:bg-sunken hover:text-ink')}>
      <Icono className="size-4.5" aria-hidden />{label}
    </NavLink>
  )
}

function Tema() {
  const [tema, setTema] = useState(leerTema)
  return (
    <div role="radiogroup" aria-label="Tema" className="mx-3 flex gap-1">
      {TEMAS.map(([v, nombre, Icono]) => (
        <button key={v} type="button" role="radio" aria-checked={tema === v} aria-label={nombre} title={`Tema ${nombre.toLowerCase()}`} onClick={() => { guardarTema(v); setTema(v) }}
          className={cn('rounded-md p-2', tema === v ? 'bg-sunken text-ink' : 'text-ink-3 hover:text-ink')}><Icono className="size-4" aria-hidden /></button>
      ))}
    </div>
  )
}
