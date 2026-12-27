import { lazy, Suspense, useEffect, useState } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { api } from './lib/api'
import Layout from './components/Layout'
import { ErrorState, Skeleton, useFeedback } from './components/ui/Feedback'
import { PageHeader } from './components/ui/Page'
import Entrar from './pages/Entrar'

const Inicio = lazy(() => import('./pages/Inicio'))
const Movimientos = lazy(() => import('./pages/Movimientos'))
const Pagos = lazy(() => import('./pages/Pagos'))
const Cuentas = lazy(() => import('./pages/Cuentas'))
const Analisis = lazy(() => import('./pages/Analisis'))
const Presupuesto = lazy(() => import('./pages/Presupuesto'))
const Sistema = lazy(() => import('./pages/Sistema'))

/** Direcciones de la versión anterior: los enlaces guardados siguen abriendo algo útil. */
const VIEJAS = {
  '/board': '/', '/dashboard': '/analisis', '/monthly': '/analisis', '/rubros': '/analisis?tab=categorias', '/flujo': '/analisis',
  '/insights': '/analisis?tab=recurrentes', '/forecast/*': '/presupuesto', '/sincat': '/movimientos?vista=sin-categoria',
  '/diagnostico/*': '/movimientos?vista=revisar', '/transferencias': '/movimientos?vista=transferencias', '/ingresos': '/movimientos?tipo=ingreso,nomina',
  '/bills/*': '/pagos', '/alquiler': '/pagos?tab=recurrentes', '/amazon': '/sistema?tab=amazon', '/mantenimiento/*': '/cuentas?tab=estados',
  '/ingesta': '/sistema?tab=correos', '/conciliacion': '/sistema?tab=conciliacion',
}

export default function App() {
  const [sesion, setSesion] = useState({ estado: 'cargando' })
  const qc = useQueryClient()
  const { toast } = useFeedback()
  const revisar = () => api('/auth/me').then(s => setSesion({ estado: s.authenticated ? 'dentro' : 'fuera', ...s }), error => setSesion({ estado: 'error', error }))

  useEffect(() => {
    revisar()
    const vencida = () => { qc.clear(); setSesion(s => ({ ...s, estado: 'fuera', vencida: true })) }
    window.addEventListener('sesion-vencida', vencida)
    return () => window.removeEventListener('sesion-vencida', vencida)
  }, [qc])

  if (sesion.estado === 'cargando') return null
  if (sesion.estado === 'error') return <div className="mx-auto max-w-lg px-4 pt-24"><ErrorState error={sesion.error} onRetry={revisar} /></div>
  if (sesion.estado === 'fuera') return <Entrar vencida={sesion.vencida} configurada={sesion.configurada} onEntrar={username => setSesion({ estado: 'dentro', username })} />

  const salir = async () => {
    try { await api('/auth/logout', { method: 'POST' }) } catch { return toast('No se pudo cerrar la sesión: sigue abierta. Inténtalo de nuevo.', 'error') }
    qc.clear()
    setSesion({ estado: 'fuera', configurada: true })
  }
  return (
    <Layout onSalir={salir}>
      <Suspense fallback={<Skeleton rows={8} className="pt-2" />}>
        <Routes>
          <Route path="/" element={<Inicio />} />
          <Route path="/movimientos" element={<Movimientos />} />
          <Route path="/pagos" element={<Pagos />} />
          <Route path="/cuentas" element={<Cuentas />} />
          <Route path="/analisis" element={<Analisis />} />
          <Route path="/presupuesto" element={<Presupuesto />} />
          <Route path="/sistema" element={<Sistema />} />
          {Object.entries(VIEJAS).map(([de, a]) => <Route key={de} path={de} element={<Navigate to={a} replace />} />)}
          <Route path="*" element={<NoExiste />} />
        </Routes>
      </Suspense>
    </Layout>
  )
}

function NoExiste() {
  const { pathname } = useLocation()
  return <PageHeader title="Esa página no existe" lead={`No hay nada en ${pathname}. Usa el menú para seguir.`} />
}
