'use client'

import { useEffect, useRef, useState, useTransition, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Activity, ArrowRight, CalendarDays, CreditCard, KeyRound, LogOut, QrCode, ShieldCheck } from 'lucide-react'
import { activatePortalCode } from '@/app/actions/portal'
import { authClient } from '@/lib/auth-client'
import { formatPortalCode, normalizePortalCode, PORTAL_CODE_LENGTH } from '@/lib/portal'

type Props = {
  signedIn: boolean
  initialCode?: string
  autoActivate?: boolean
  staffSession?: boolean
}

const PORTAL_CODE_STORAGE_KEY = 'pulso:portal-code'
const SIGN_IN_RETURN = '/sign-in?next=%2Fportal%2Factivar'

const benefits = [
  { icon: QrCode, title: 'Pase de acceso', copy: 'Tu código QR para entrar al gimnasio.' },
  { icon: CalendarDays, title: 'Clases y reservas', copy: 'Reserva tu lugar y cancela cuando lo necesites.' },
  { icon: CreditCard, title: 'Pagos claros', copy: 'Revisa tu membresía y tus cuotas pendientes.' },
]

export default function PortalEntry({ signedIn, initialCode = '', autoActivate = false, staffSession = false }: Props) {
  const router = useRouter()
  const [rawCode, setRawCode] = useState(() => normalizePortalCode(initialCode) ?? '')
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const [redirectingToSignIn, setRedirectingToSignIn] = useState(false)
  const attempted = useRef(false)
  const displayCode = rawCode ? formatPortalCode(rawCode) : ''

  function activate(code: string) {
    setError(null)
    startTransition(async () => {
      try {
        await activatePortalCode(code)
        router.replace('/portal')
        router.refresh()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'No se pudo activar tu acceso. Inténtalo de nuevo.')
      }
    })
  }

  // El código recibido por enlace se mueve a sessionStorage y se borra de la
  // URL antes de cualquier redirección al inicio de sesión.
  useEffect(() => {
    const normalized = normalizePortalCode(initialCode)
    if (!normalized) return
    try {
      sessionStorage.setItem(PORTAL_CODE_STORAGE_KEY, normalized)
    } catch {
      // Sin sessionStorage el usuario puede escribir el código manualmente.
    }
    setRawCode(normalized)
    if (!signedIn) {
      setRedirectingToSignIn(true)
      router.replace(SIGN_IN_RETURN)
      return
    }
    router.replace('/portal/activar')
  }, [initialCode, router, signedIn])

  useEffect(() => {
    if (!autoActivate || !signedIn || attempted.current) return
    let normalized = normalizePortalCode(rawCode)
    if (!normalized) {
      try {
        normalized = normalizePortalCode(sessionStorage.getItem(PORTAL_CODE_STORAGE_KEY) ?? '')
        if (normalized) sessionStorage.removeItem(PORTAL_CODE_STORAGE_KEY)
      } catch {
        normalized = null
      }
    }
    if (!normalized) return
    attempted.current = true
    activate(normalized)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoActivate, signedIn])

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const normalized = normalizePortalCode(rawCode)
    if (!normalized) {
      setError('El código tiene 12 caracteres. Revísalo e inténtalo de nuevo.')
      return
    }
    if (!signedIn) {
      try {
        sessionStorage.setItem(PORTAL_CODE_STORAGE_KEY, normalized)
      } catch {
        // Sin sessionStorage se conserva en el campo del formulario.
      }
      router.push(SIGN_IN_RETURN)
      return
    }
    activate(normalized)
  }

  function signOut() {
    startTransition(async () => {
      await authClient.signOut()
      router.refresh()
    })
  }

  return (
    <main className="portal-entry">
      <section className="portal-entry-visual">
        <a className="portal-entry-brand" href="/portal" aria-label="Pulso, portal del socio">
          <span className="brand-mark"><Activity size={18} strokeWidth={2.6} /></span>
          <span>pulso<span className="brand-period">.</span></span>
        </a>
        <div className="portal-entry-pitch">
          <span className="eyebrow">PORTAL DEL SOCIO</span>
          <h1>Tu gimnasio te acompaña, también fuera del salón.</h1>
          <p>Activa tu acceso con el código que te dio recepción y consulta todo lo que necesitas desde tu cuenta.</p>
          <ul>
            {benefits.map(({ icon: Icon, title, copy }) => (
              <li key={title}>
                <span><Icon size={16} /></span>
                <div><strong>{title}</strong><small>{copy}</small></div>
              </li>
            ))}
          </ul>
        </div>
        <p className="portal-entry-foot">Pulso · Gestión inteligente para gimnasios</p>
      </section>

      <section className="portal-entry-panel" aria-labelledby="portal-entry-title">
        <div className="portal-entry-card">
          {(isPending && autoActivate) || redirectingToSignIn ? (
            <div className="portal-activating" role="status">
              <span className="portal-spinner" aria-hidden="true" />
              <h1 id="portal-entry-title">{redirectingToSignIn ? 'Preparando tu acceso…' : 'Activando tu acceso…'}</h1>
              <p>{redirectingToSignIn ? 'Te llevamos a iniciar sesión para vincular tu código.' : 'Estamos vinculando tu cuenta con tu perfil de socio.'}</p>
            </div>
          ) : (
            <>
              <span className="portal-entry-kicker"><ShieldCheck size={14} /> Acceso privado</span>
              <h1 id="portal-entry-title">Activa tu portal</h1>
              <p className="portal-entry-lead">
                {signedIn
                  ? 'Ingresa el código de 12 caracteres que te entregó el gimnasio.'
                  : 'Ingresa tu código. Te pediremos iniciar sesión o crear tu cuenta para vincularla.'}
              </p>
              {staffSession && (
                <p className="portal-entry-staff">
                  Estás con una cuenta del equipo. Si el código es para un socio, cierra sesión y entra con su cuenta.
                </p>
              )}

              <form className="portal-code-form" onSubmit={handleSubmit}>
                <label htmlFor="portal-code">Código de activación</label>
                <div className="portal-code-input">
                  <KeyRound size={16} aria-hidden="true" />
                  <input
                    id="portal-code"
                    name="codigo"
                    value={displayCode}
                    onChange={event => {
                      const next = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, PORTAL_CODE_LENGTH)
                      setRawCode(next)
                      setError(null)
                    }}
                    placeholder="XXXX-XXXX-XXXX"
                    autoComplete="one-time-code"
                    autoCapitalize="characters"
                    spellCheck={false}
                    maxLength={14}
                    aria-describedby="portal-code-help"
                  />
                </div>
                <small id="portal-code-help">Lo encuentras en el mensaje o la tarjeta que te dio recepción.</small>
                {error && <p className="portal-entry-error" role="alert">{error}</p>}
                <button type="submit" className="portal-entry-submit" disabled={isPending || rawCode.length !== PORTAL_CODE_LENGTH}>
                  {isPending ? 'Activando…' : signedIn ? 'Activar mi portal' : 'Continuar'}
                  {!isPending && <ArrowRight size={16} />}
                </button>
              </form>

              <div className="portal-entry-steps">
                <span><b>1</b> Pide tu código en recepción.</span>
                <span><b>2</b> Inicia sesión o crea tu cuenta.</span>
                <span><b>3</b> Listo: tu membresía queda a mano.</span>
              </div>
            </>
          )}

          <div className="portal-entry-links">
            {signedIn ? (
              <>
                <button type="button" onClick={signOut} disabled={isPending}><LogOut size={13} /> Cerrar sesión</button>
                <a href="/">Soy parte del equipo del gimnasio</a>
              </>
            ) : (
              <>
                <a href="/sign-in">Ya tengo cuenta</a>
                <a href="/sign-up">Crear mi cuenta</a>
              </>
            )}
          </div>
        </div>
      </section>
    </main>
  )
}
