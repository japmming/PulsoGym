import Link from 'next/link'
import { ArrowLeft, Compass } from 'lucide-react'

export default function NotFound() {
  return <main className="status-screen">
    <div className="status-card">
      <span className="status-brand">pulso<span>.</span></span>
      <span className="status-icon"><Compass size={22} /></span>
      <h1>Esta página no existe</h1>
      <p>Puede que el enlace haya cambiado o que la sección ya no esté disponible para tu rol.</p>
      <div className="status-actions">
        <Link className="add-member-button" href="/"><ArrowLeft size={15} /> Ir al panel</Link>
      </div>
    </div>
  </main>
}
