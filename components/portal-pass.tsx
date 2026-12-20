'use client'

import { useEffect, useState } from 'react'
import { QrCode } from 'lucide-react'

type Props = {
  membershipId: string
  memberName: string
  startsOn: string
  endsOn: string
  active: boolean
}

const dateFormatter = new Intl.DateTimeFormat('es-PE', { day: '2-digit', month: 'short', year: 'numeric' })

export default function PortalPass({ membershipId, memberName, startsOn, endsOn, active }: Props) {
  const [image, setImage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    import('qrcode')
      .then(({ default: QRCode }) => QRCode.toDataURL(`pulso:${membershipId}`, {
        width: 320,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#25352b', light: '#ffffff' },
      }))
      .then(value => { if (!cancelled) setImage(value) })
      .catch(() => { if (!cancelled) setError('No se pudo generar tu código QR.') })
    return () => { cancelled = true }
  }, [membershipId])

  return (
    <section className={`portal-pass${active ? '' : ' portal-pass-inactive'}`} aria-labelledby="portal-pass-title">
      <div className="portal-pass-copy">
        <span className="eyebrow">PASE DE ACCESO</span>
        <h2 id="portal-pass-title"><QrCode size={17} /> Tu entrada al gimnasio</h2>
        <p>Presenta este código en recepción. El personal lo escanea y valida tu membresía al instante.</p>
        <div className="portal-pass-dates">
          <span><small>DESDE</small><strong>{dateFormatter.format(new Date(`${startsOn}T12:00:00Z`))}</strong></span>
          <span><small>HASTA</small><strong>{dateFormatter.format(new Date(`${endsOn}T12:00:00Z`))}</strong></span>
        </div>
        <small className="portal-pass-note">Se actualiza automáticamente cuando el gimnasio renueva tu plan.</small>
      </div>
      <div className="portal-pass-qr">
        {image ? <img src={image} alt={`Código QR de acceso de ${memberName}`} /> : error ? <p role="alert">{error}</p> : <span className="portal-spinner" role="status" aria-label="Generando código QR" />}
      </div>
    </section>
  )
}
