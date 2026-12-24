'use client'

import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { MemberMembership } from '@/app/actions/memberships'
import { useDialogA11y } from '@/lib/use-dialog-a11y'

export default function MemberPass({ membership }: { membership: MemberMembership }) {
  const [open, setOpen] = useState(false)
  const [image, setImage] = useState('')
  const [error, setError] = useState('')
  const dialogRef = useRef<HTMLElement>(null)
  const close = (): void => { setOpen(false) }
  useDialogA11y(open, dialogRef, close)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    import('qrcode').then(({ default: QRCode }) => QRCode.toDataURL(`pulso:${membership.id}`, { width: 280, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#25352b', light: '#ffffff' } })).then(value => {
      if (!cancelled) setImage(value)
    }).catch(() => {
      if (!cancelled) setError('No se pudo generar el código QR.')
    })
    return () => { cancelled = true }
  }, [open, membership.id])

  return <>
    <button className="filter-button member-pass-trigger" onClick={() => { setImage(''); setError(''); setOpen(true) }}>Ver pase QR</button>
    {open && <div className="member-pass-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) close() }}><section className="member-pass-dialog" role="dialog" aria-modal="true" aria-labelledby="member-pass-title" ref={dialogRef} tabIndex={-1}><button className="icon-button member-pass-close" aria-label="Cerrar pase QR" onClick={() => close()}><X size={17} /></button><div className="eyebrow">PULSO · PASE DE ACCESO</div><h2 id="member-pass-title">{membership.memberName}</h2><p>Presenta este código en recepción para registrar tu entrada.</p>{image ? <img className="member-pass-qr" src={image} alt={`Código QR de acceso de ${membership.memberName}`} /> : error ? <p className="member-pass-error" role="alert">{error}</p> : <div className="member-pass-loading" role="status">Generando pase…</div>}<div className="member-pass-details"><span><small>INICIO</small><strong>{membership.startsOn}</strong></span><span><small>VENCIMIENTO</small><strong>{membership.endsOn}</strong></span></div><small className="member-pass-note">El acceso se valida en tiempo real en el gimnasio.</small></section></div>}
  </>
}
