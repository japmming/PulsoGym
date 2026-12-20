export default function Loading() {
  return <main className="status-screen" aria-busy="true" aria-live="polite">
    <div className="status-card">
      <span className="status-brand">pulso<span>.</span></span>
      <div className="status-spinner" aria-hidden="true" />
      <h1>Preparando tu portal</h1>
      <p>Estamos cargando tu membresía, tus clases y tus pagos.</p>
      <div className="status-skeleton" aria-hidden="true">
        <span /><span /><span />
      </div>
    </div>
  </main>
}
