import { useState } from 'react'
import { Plus } from 'lucide-react'
import { useApi } from '@/lib/queries'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import Button from '@/components/ui/Button'
import { PageHeader, UrlTabs, useTab } from '@/components/ui/Page'
import Cuenta from './cuentas/Cuenta'
import CuentaSheet from './cuentas/CuentaSheet'
import Estado from './cuentas/Estado'
import Estados from './cuentas/Estados'
import Saldos from './cuentas/Saldos'
import Subir from './cuentas/Subir'
import Tarjetas from './cuentas/Tarjetas'
import Terminales from './cuentas/Terminales'

const VISTAS = { saldos: Saldos, tarjetas: Tarjetas, terminales: Terminales, estados: Estados, subir: Subir }

export default function Cuentas() {
  const { get } = useUrlFilters()
  const [nueva, setNueva] = useState(false)
  const sueltos = useApi('/cuentas/terminales').data?.sin_asignar.length
  const tabs = [
    { key: 'saldos', label: 'Saldos' }, { key: 'tarjetas', label: 'Tarjetas' }, { key: 'terminales', label: 'Terminales', n: sueltos },
    { key: 'estados', label: 'Estados' }, { key: 'subir', label: 'Subir' },
  ]
  const tab = useTab(tabs)
  if (tab === 'estados' && get('estado')) return <Estado id={get('estado')} />
  if (get('cuenta')) return <Cuenta id={get('cuenta')} />

  const Vista = VISTAS[tab]
  const agrega = tab === 'saldos' ? 'banco' : tab === 'tarjetas' ? 'tarjeta' : null
  return (
    <>
      <PageHeader title="Cuentas" actions={agrega && <Button icon={Plus} onClick={() => setNueva(true)}>{agrega === 'banco' ? 'Agregar cuenta' : 'Agregar tarjeta'}</Button>} />
      <UrlTabs items={tabs} label="Secciones de Cuentas" />
      <Vista />
      {nueva && <CuentaSheet tipo={agrega} onClose={() => setNueva(false)} />}
    </>
  )
}
