import Status from '@/components/ui/Status'
import { Section } from '@/components/ui/Page'

/** Qué servicios externos tienen su llave en el servidor. Solo sí o no: los valores no salen de ahí. */
export default function Estado({ integraciones }) {
  return (
    <Section title="Servicios conectados" note="Las llaves se cambian en el servidor, no aquí">
      <ul className="border-t border-rule">
        {integraciones.map(i => (
          <li key={i.nombre} className="flex items-center justify-between gap-4 border-b border-rule py-3">
            <div className="min-w-0">
              <p className="font-medium">{i.nombre}</p>
              <p className="text-sm text-ink-2">{i.para}</p>
            </div>
            <Status tone={i.configurada ? 'good' : 'idle'}>{i.configurada ? 'Configurado' : 'Sin configurar'}</Status>
          </li>
        ))}
      </ul>
    </Section>
  )
}
