'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Activity, ArrowRight } from 'lucide-react'
import { authClient } from '@/lib/auth-client'

type AuthFormProps = { mode: 'sign-in' | 'sign-up'; nextPath?: string }

export function AuthForm({ mode, nextPath = '/' }: AuthFormProps) {
  const router = useRouter()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isReady, setIsReady] = useState(false)
  const isSignUp = mode === 'sign-up'

  // Evita que el formulario se envíe de forma nativa antes de hidratar:
  // sin JS no hay envío nativo y las credenciales nunca viajan por la URL.
  useEffect(() => {
    setIsReady(true)
  }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)

    try {
      const result = isSignUp
        ? await authClient.signUp.email({ email, password, name: name.trim() })
        : await authClient.signIn.email({ email, password })

      if (result.error) {
        setError('No pudimos validar tus datos. Revisa tu correo y contraseña e inténtalo de nuevo.')
        return
      }

      router.replace(nextPath)
      router.refresh()
    } catch {
      setError('No pudimos conectar con tu cuenta. Inténtalo de nuevo en unos momentos.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="auth-title">
        <a className="auth-brand" href="/" aria-label="Pulso, inicio">
          <span className="brand-mark"><Activity size={19} strokeWidth={2.6} /></span>
          <span>pulso<span className="brand-period">.</span></span>
        </a>
        <div className="auth-intro">
          <span className="eyebrow">TU ESTUDIO, EN EQUILIBRIO</span>
          <h1 id="auth-title">{isSignUp ? 'Empieza con Pulso.' : 'Qué bueno verte.'}</h1>
          <p>{isSignUp ? 'Crea tu cuenta para organizar la gestión de tu gimnasio.' : 'Ingresa a tu espacio de trabajo.'}</p>
        </div>
        <form className="auth-form" method="post" onSubmit={handleSubmit}>
          {isSignUp && (
            <label htmlFor="auth-name">Nombre completo
              <input id="auth-name" name="name" autoComplete="name" required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
            </label>
          )}
          <label htmlFor="auth-email">Correo electrónico
            <input id="auth-email" name="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          <label htmlFor="auth-password">Contraseña
            <input id="auth-password" name="password" type="password" autoComplete={isSignUp ? 'new-password' : 'current-password'} minLength={8} maxLength={128} required value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="auth-submit" type="submit" disabled={!isReady || isSubmitting}>
            {isSubmitting ? 'Un momento…' : isSignUp ? 'Crear cuenta' : 'Iniciar sesión'}
            {!isSubmitting && <ArrowRight size={16} />}
          </button>
        </form>
        <p className="auth-switch">
          {isSignUp ? '¿Ya tienes cuenta?' : '¿Aún no tienes cuenta?'}{' '}
          <Link href={nextPath === '/' ? (isSignUp ? '/sign-in' : '/sign-up') : `${isSignUp ? '/sign-in' : '/sign-up'}?next=${encodeURIComponent(nextPath)}`}>{isSignUp ? 'Inicia sesión' : 'Crear cuenta'}</Link>
        </p>
        <p className="auth-switch auth-portal-switch"><Link href="/portal">¿Eres socio? Activa tu portal</Link></p>
        <p className="auth-note">Tu información financiera es privada y solo visible desde tu cuenta.</p>
      </section>
    </main>
  )
}
