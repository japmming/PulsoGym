export function AuthLoading() {
  return <main className="status-screen" aria-busy="true" aria-live="polite">
    <div className="status-card">
      <span className="status-brand">pulso<span>.</span></span>
      <div className="status-spinner" aria-hidden="true" />
      <h1>Preparando tu acceso</h1>
      <p>Estamos verificando tu sesión. Un momento.</p>
    </div>
  </main>
}
