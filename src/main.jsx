import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { FeedbackProvider } from './components/ui/Feedback'
import { HintProvider } from './components/ui/Menu'
import { aplicarTema } from './lib/theme'
import App from './App'
import './index.css'

aplicarTema()

const cliente = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      // Un 4xx no se arregla repitiendo; un corte de red o un 5xx, a veces sí.
      retry: (n, e) => n < 2 && !(e.status >= 400 && e.status < 500),
    },
  },
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <QueryClientProvider client={cliente}>
      <BrowserRouter>
        <HintProvider>
          <FeedbackProvider><App /></FeedbackProvider>
        </HintProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
