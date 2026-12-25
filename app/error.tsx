'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { RefreshCw, TriangleAlert } from 'lucide-react'

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // En producción el mensaje del error puede contener datos internos;
    // sólo se registra el digest asignado por Next.js.
    if (process.env.NODE_ENV === 'production') {
      console.error('Error en el panel de Pulso:', error.digest ?? 'sin-referencia')
    } else {
      console.error('Error en el panel de Pulso:', error)
    }
  }, [error])

  return <main className="status-screen" role="alert">
    <div className="status-card">
      <span className="status-brand">pulso<span>.</span></span>
      <span className="status-icon status-icon-error"><TriangleAlert size={22} /></span>
      <h1>Algo se detuvo en el panel</h1>
      <p>No pudimos cargar esta sección. Tus datos siguen a salvo; intenta de nuevo.</p>
      <div className="status-actions">
        <button className="add-member-button" onClick={reset}><RefreshCw size={15} /> Reintentar</button>
        <Link className="filter-button" href="/">Volver al resumen</Link>
      </div>
      {error.digest && <small className="status-digest">Referencia: {error.digest}</small>}
    </div>
  </main>
}
