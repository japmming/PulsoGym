'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Check, Copy, ExternalLink, KeyRound, ShieldCheck, ShieldOff } from 'lucide-react'
import { createPortalCode, revokePortalAccess, type PortalCodeResult } from '@/app/actions/portal-access'
import type { MemberPortalState } from '@/app/actions/gym-members'

type Props = {
  memberId: string
  memberName: string
  portal: MemberPortalState
  canManage: boolean
}

const dateFormatter = new Intl.DateTimeFormat('es-PE', { day: '2-digit', month: 'short', year: 'numeric' })

function formatDate(value: string) {
  return dateFormatter.format(new Date(value))
}

function statusCopy(portal: MemberPortalState) {
  if (portal.status === 'active') return { label: 'Portal activo', detail: 'El socio ya puede ingresar con su cuenta.' }
  if (portal.status === 'pending') return { label: 'Código pendiente', detail: portal.expiresAt ? `Sin usar hasta el ${formatDate(portal.expiresAt)}.` : 'Sin usar.' }
  if (portal.status === 'expired') return { label: 'Código vencido', detail: 'Genera uno nuevo para activar el portal.' }
  return { label: 'Sin acceso', detail: 'Genera un código para que el socio active su cuenta.' }
}

export default function MemberPortalAccess({ memberId, memberName, portal, canManage }: Props) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [generated, setGenerated] = useState<PortalCodeResult | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const copy = statusCopy(portal)
  const hasCode = generated || portal.status === 'pending'

  function generate() {
    setError(null)
    setCopied(false)
    startTransition(async () => {
      try {
        const result = await createPortalCode(memberId)
        setGenerated(result)
        router.refresh()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'No se pudo generar el código.')
      }
    })
  }

  function revoke() {
    setError(null)
    setCopied(false)
    startTransition(async () => {
      try {
        await revokePortalAccess(memberId)
        setGenerated(null)
        router.refresh()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'No se pudo revocar el acceso.')
      }
    })
  }

  async function copyCode() {
    if (!generated) return
    try {
      await navigator.clipboard.writeText(generated.code)
      setCopied(true)
    } catch {
      setError('No se pudo copiar automáticamente. Selecciona el código y cópialo.')
    }
  }

  return (
    <div className="portal-access">
      <div className="portal-access-head">
        <span className="portal-access-icon" aria-hidden="true">
          {portal.status === 'active' ? <ShieldCheck size={17} /> : <ShieldOff size={17} />}
        </span>
        <div className="portal-access-copy">
          <small>PORTAL DEL SOCIO</small>
          <strong>Acceso del socio</strong>
          <span>{copy.detail}</span>
        </div>
        <span className={`portal-access-badge portal-access-${portal.status}`}>{copy.label}</span>
      </div>

      {generated && (
        <div className="portal-code-box">
          <div className="portal-code-heading">
            <span>Código de activación · se muestra una sola vez</span>
            <button type="button" onClick={copyCode}>
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? 'Copiado' : 'Copiar'}
            </button>
          </div>
          <code>{generated.code}</code>
          <small>
            Compártelo con {memberName}. Vence el {formatDate(generated.expiresAt)} y sólo funciona con una cuenta.
          </small>
        </div>
      )}

      {!generated && portal.status === 'pending' && (
        <p className="portal-access-hint">
          Hay un código vigente para este socio, pero por seguridad no se puede volver a mostrar. Genera uno nuevo si se perdió.
        </p>
      )}

      <div className="portal-access-actions">
        <a href="/portal" target="_blank" rel="noreferrer">
          <ExternalLink size={13} /> Abrir portal
        </a>
        {canManage && portal.status !== 'active' && (
          <button type="button" onClick={generate} disabled={isPending}>
            <KeyRound size={13} /> {hasCode ? 'Generar código nuevo' : 'Generar código'}
          </button>
        )}
        {canManage && (portal.status === 'active' || portal.status === 'pending') && (
          <button type="button" className="portal-access-revoke" onClick={revoke} disabled={isPending}>
            <ShieldOff size={13} /> Revocar acceso
          </button>
        )}
      </div>

      {portal.status === 'pending' && !generated && <small className="portal-access-note">Generar un código nuevo invalida el anterior.</small>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  )
}
