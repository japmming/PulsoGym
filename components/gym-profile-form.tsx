'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Activity, ArrowRight, Check, Clock3, LockKeyhole, MapPin } from 'lucide-react'
import { saveGymProfile } from '@/app/actions/gym-profile'
import { configureCashPin } from '@/app/actions/cash'
import type { gymProfiles } from '@/lib/db/schema'

type GymProfile = typeof gymProfiles.$inferSelect

type GymProfileFormProps = {
  profile: GymProfile | null
  mode: 'onboarding' | 'settings'
}

const timezones = [
  ['America/Lima', 'Lima · GMT-5'],
  ['America/Bogota', 'Bogotá · GMT-5'],
  ['America/Mexico_City', 'Ciudad de México · GMT-6'],
  ['America/Santiago', 'Santiago · Chile'],
  ['America/Argentina/Buenos_Aires', 'Buenos Aires · GMT-3'],
  ['America/New_York', 'Nueva York · GMT-5'],
  ['Europe/Madrid', 'Madrid · GMT+1'],
] as const

export default function GymProfileForm({ profile, mode }: GymProfileFormProps) {
  const router = useRouter()
  const [error, setError] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [cashPin, setCashPin] = useState('')
  const [pinSaving, setPinSaving] = useState(false)
  const isOnboarding = mode === 'onboarding'

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setIsSaving(true)
    const form = new FormData(event.currentTarget)
    try {
      const result = await saveGymProfile({
        name: String(form.get('name') ?? ''),
        currency: String(form.get('currency') ?? ''),
        timezone: String(form.get('timezone') ?? ''),
        phone: String(form.get('phone') ?? ''),
        address: String(form.get('address') ?? ''),
        weekdaysHours: String(form.get('weekdaysHours') ?? ''),
        weekendsHours: String(form.get('weekendsHours') ?? ''),
      })
      if (result.error) {
        setError(result.error)
        return
      }
      router.replace('/')
      router.refresh()
    } catch {
      setError('No se pudo guardar la configuración. Inténtalo de nuevo.')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleCashPin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setPinSaving(true)
    try {
      await configureCashPin({ pin: cashPin || null })
      setCashPin('')
      router.refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo actualizar el PIN de caja.')
    } finally {
      setPinSaving(false)
    }
  }

  return (
    <main className={isOnboarding ? 'gym-onboarding' : 'gym-settings'}>
      <section className="gym-profile-card" aria-labelledby="gym-profile-title">
        <a className="gym-profile-brand" href="/" aria-label="Pulso, inicio">
          <span className="brand-mark"><Activity size={18} strokeWidth={2.6} /></span>
          <span>pulso<span className="brand-period">.</span></span>
        </a>
        <div className="gym-profile-intro">
          <span className="eyebrow">{isOnboarding ? 'PRIMEROS PASOS' : 'ESPACIO DE TRABAJO'}</span>
          <h1 id="gym-profile-title">{isOnboarding ? 'Cuéntanos de tu gimnasio.' : 'Configuración del gimnasio'}</h1>
          <p>{isOnboarding ? 'Prepara tu espacio en Pulso. Podrás ajustar estos datos cuando quieras.' : 'Mantén actualizados los datos y horarios de tu espacio.'}</p>
        </div>
        <form className="gym-profile-form" onSubmit={handleSubmit}>
          <label htmlFor="gym-name">Nombre del gimnasio
            <input id="gym-name" name="name" required minLength={2} maxLength={100} defaultValue={profile?.name ?? ''} placeholder="Ej. Norte Training" />
          </label>
          <div className="gym-form-row">
            <label htmlFor="gym-currency">Moneda
              <select id="gym-currency" name="currency" defaultValue={profile?.currency ?? 'PEN'}>
                <option value="PEN">PEN · Sol peruano</option>
                <option value="USD">USD · Dólar estadounidense</option>
                <option value="MXN">MXN · Peso mexicano</option>
                <option value="COP">COP · Peso colombiano</option>
                <option value="CLP">CLP · Peso chileno</option>
                <option value="ARS">ARS · Peso argentino</option>
                <option value="EUR">EUR · Euro</option>
              </select>
            </label>
            <label htmlFor="gym-timezone">Zona horaria
              <select id="gym-timezone" name="timezone" defaultValue={profile?.timezone ?? 'America/Lima'}>
                {timezones.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </div>
          <div className="gym-profile-divider"><MapPin size={15} /><span>Contacto y ubicación</span></div>
          <div className="gym-form-row">
            <label htmlFor="gym-phone">Teléfono <span>(opcional)</span>
              <input id="gym-phone" name="phone" type="tel" maxLength={40} defaultValue={profile?.phone ?? ''} placeholder="+51 999 999 999" />
            </label>
            <label htmlFor="gym-address">Dirección <span>(opcional)</span>
              <input id="gym-address" name="address" maxLength={180} defaultValue={profile?.address ?? ''} placeholder="Calle, ciudad" />
            </label>
          </div>
          <div className="gym-profile-divider"><Clock3 size={15} /><span>Horario de atención</span></div>
          <div className="gym-form-row">
            <label htmlFor="gym-weekdays">Lunes a viernes
              <input id="gym-weekdays" name="weekdaysHours" maxLength={60} defaultValue={profile?.openingHours?.weekdays ?? '06:00–22:00'} placeholder="06:00–22:00" />
            </label>
            <label htmlFor="gym-weekends">Fines de semana
              <input id="gym-weekends" name="weekendsHours" maxLength={60} defaultValue={profile?.openingHours?.weekends ?? '08:00–18:00'} placeholder="08:00–18:00" />
            </label>
          </div>
          {error && <p className="gym-profile-error" role="alert">{error}</p>}
          <button className="gym-profile-submit" type="submit" disabled={isSaving}>
            {isSaving ? 'Guardando…' : isOnboarding ? 'Crear espacio' : 'Guardar cambios'}
            {isSaving ? <span className="gym-saving-dot" aria-hidden="true" /> : isOnboarding ? <ArrowRight size={16} /> : <Check size={16} />}
          </button>
        </form>
        {!isOnboarding && <form className="gym-profile-form gym-pin-form" onSubmit={handleCashPin}>
          <div className="gym-profile-divider"><LockKeyhole size={15} /><span>PIN de caja</span></div>
          <p className="gym-profile-help">{profile?.cashPinEnabled ? 'Ya hay un PIN activo. Déjalo vacío y guarda para desactivarlo.' : 'Configura un PIN de 4 a 8 dígitos para corregir cierres de caja guardados.'}</p>
          <label htmlFor="cash-pin">Nuevo PIN
            <input id="cash-pin" name="cashPin" type="password" inputMode="numeric" minLength={4} maxLength={8} pattern="\d{4,8}" value={cashPin} onChange={event => setCashPin(event.target.value.replace(/\D/g, '').slice(0, 8))} placeholder={profile?.cashPinEnabled ? '••••' : 'Ej. 4821'} />
          </label>
          <button className="gym-profile-submit" type="submit" disabled={pinSaving}>{pinSaving ? 'Guardando…' : profile?.cashPinEnabled ? 'Actualizar o desactivar PIN' : 'Guardar PIN'}{pinSaving ? <span className="gym-saving-dot" aria-hidden="true" /> : <Check size={16} />}</button>
        </form>}
        <p className="gym-profile-note">Los datos de tu gimnasio y sus operaciones se mantienen aislados de otras cuentas.</p>
      </section>
    </main>
  )
}
