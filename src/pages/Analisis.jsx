import { PageHeader, UrlTabs, useTab } from '@/components/ui/Page'
import Categorias from './analisis/Categorias'
import Habitos from './analisis/Habitos'
import Meses from './analisis/Meses'
import Recurrentes from './analisis/Recurrentes'
import { PeriodoPicker, useMesUrl, usePeriodo } from './analisis/periodo'

const TABS = [{ key: 'meses', label: 'Meses' }, { key: 'categorias', label: 'Categorías' }, { key: 'recurrentes', label: 'Recurrentes' }, { key: 'habitos', label: 'Hábitos' }]

export default function Analisis() {
  const tab = useTab(TABS)
  const mes = useMesUrl('mes')
  const periodo = usePeriodo()
  // Recurrentes siempre mira el último año, y dentro de un mes el período es ese mes.
  const conPeriodo = tab !== 'recurrentes' && !(tab === 'meses' && mes)
  return (
    <>
      <PageHeader title="Análisis" actions={conPeriodo && <PeriodoPicker periodo={periodo} />} />
      <UrlTabs items={TABS} keep={['desde', 'hasta']} />
      {tab === 'meses' && <Meses periodo={periodo} />}
      {tab === 'categorias' && <Categorias periodo={periodo} />}
      {tab === 'recurrentes' && <Recurrentes />}
      {tab === 'habitos' && <Habitos periodo={periodo} />}
    </>
  )
}
