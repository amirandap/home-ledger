import { forwardRef } from 'react'
import { Link } from 'react-router-dom'
import { LoaderCircle } from 'lucide-react'
import { cn } from '@/lib/cn'

const VARIANTES = {
  primary: 'bg-accent text-accent-ink hover:brightness-110',
  secondary: 'border border-edge/60 bg-page text-ink hover:bg-sunken',
  ghost: 'text-ink-2 hover:bg-sunken hover:text-ink',
  danger: 'border border-bad/50 bg-page text-bad hover:bg-bad-soft',
}
const TAMANOS = { sm: 'h-8 gap-1.5 px-2.5 text-sm', md: 'h-10 gap-2 px-4 text-base' }

/**
 * Botón. Con `to` es un enlace interno. `loading` lo bloquea y muestra el giro
 * sin cambiar su ancho. Un solo `primary` por vista.
 */
const Button = forwardRef(function Button(
  { variant = 'secondary', size = 'md', icon: Icon, loading = false, disabled, to, className, children, type = 'button', ...rest }, ref,
) {
  const clases = cn(
    'inline-flex shrink-0 items-center justify-center rounded-md font-medium whitespace-nowrap transition-colors',
    'disabled:opacity-50 aria-disabled:opacity-50', VARIANTES[variant], TAMANOS[size], !children && (size === 'sm' ? 'w-8 px-0!' : 'w-10 px-0!'), className,
  )
  const contenido = (
    <>
      {loading ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : Icon && <Icon className="size-4" aria-hidden />}
      {children}
    </>
  )
  if (to) return <Link ref={ref} to={to} className={clases} {...rest}>{contenido}</Link>
  return <button ref={ref} type={type} disabled={disabled || loading} className={clases} {...rest}>{contenido}</button>
})
export default Button
