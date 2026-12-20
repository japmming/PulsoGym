'use client'

import { useState, useTransition, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import {
  Activity,
  AlertCircle,
  ArrowRight,
  CalendarDays,
  CalendarClock,
  Check,
  Clock3,
  CreditCard,
  Home,
  LogOut,
  MapPin,
  Phone,
  QrCode,
  Sparkles,
  UserRound,
  Users,
  X,
} from 'lucide-react'
import {
  cancelPortalReservation,
  reservePortalClass,
  updatePortalProfile,
  type PortalDashboard,
  type PortalPayment,
} from '@/app/actions/portal'
import { authClient } from '@/lib/auth-client'
import PortalPass from '@/components/portal-pass'

type Tab = 'inicio' | 'clases' | 'pagos' | 'perfil'

const tabs: { id: Tab; label: string; icon: typeof Home }[] = [
  { id: 'inicio', label: 'Inicio', icon: Home },
  { id: 'clases', label: 'Clases', icon: CalendarDays },
  { id: 'pagos', label: 'Pagos', icon: CreditCard },
  { id: 'perfil', label: 'Mi perfil', icon: UserRound },
]

const membershipLabels = { active: 'Membresía activa', expired: 'Membresía vencida', upcoming: 'Por comenzar', paused: 'Membresía pausada', cancelled: 'Membresía cancelada' } as const
const paymentLabels: Record<string, string> = { paid: 'Pagado', pending: 'Pendiente', overdue: 'Vencido', voided: 'Anulado', refunded: 'Reembolsado' }
const methodLabels: Record<string, string> = { cash: 'Efectivo', yape: 'Yape', transfer: 'Transferencia', card: 'Tarjeta' }
const categoryLabels: Record<string, string> = { FUERZA: 'Fuerza', PILATES: 'Pilates', CARDIO: 'Cardio', BIENESTAR: 'Bienestar' }

const dayFormatter = new Intl.DateTimeFormat('es-PE', { weekday: 'long', day: 'numeric', month: 'long' })
const weekdayShortFormatter = new Intl.DateTimeFormat('es-PE', { weekday: 'short' })
const dayNumberFormatter = new Intl.DateTimeFormat('es-PE', { day: '2-digit' })
const monthShortFormatter = new Intl.DateTimeFormat('es-PE', { month: 'short' })
const shortDateFormatter = new Intl.DateTimeFormat('es-PE', { day: '2-digit', month: 'short', year: 'numeric' })
const dateTimeFormatter = new Intl.DateTimeFormat('es-PE', { day: '2-digit', month: 'short' })

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0] ?? '').join('').toUpperCase()
}

function firstName(name: string) {
  return name.trim().split(/\s+/)[0] ?? name
}

function formatMoney(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat('es-PE', { style: 'currency', currency }).format(amount)
  } catch {
    return `${currency} ${amount.toFixed(2)}`
  }
}

function formatDate(value: string) {
  return shortDateFormatter.format(new Date(`${value}T12:00:00Z`))
}

export default function MemberPortal({ data }: { data: PortalDashboard }) {
  const router = useRouter()
  const [tab, setTab] = useState<Tab>('inicio')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const [phone, setPhone] = useState(data.member.phone ?? '')
  const [birthDate, setBirthDate] = useState(data.member.birthDate ?? '')
  const [email, setEmail] = useState(data.member.email ?? '')
  const [saved, setSaved] = useState(false)

  const { member, gym, membership, payments, checkins, sessions } = data
  const pendingPayments = payments.filter(payment => payment.status === 'pending' || payment.status === 'overdue')
  const pendingTotal = pendingPayments.reduce((total, payment) => total + payment.balance, 0)
  const nextBooking = sessions.find(session => session.reservation && session.reservation.status !== 'attended')
  const nextVisit = checkins[0]

  function signOut() {
    startTransition(async () => {
      await authClient.signOut()
      router.replace('/portal')
      router.refresh()
    })
  }

  function run(action: () => Promise<unknown>, successMessage: string) {
    setError(null)
    setNotice(null)
    startTransition(async () => {
      try {
        await action()
        setNotice(successMessage)
        router.refresh()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'No se pudo completar la acción.')
      }
    })
  }

  function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaved(false)
    setError(null)
    startTransition(async () => {
      try {
        await updatePortalProfile({ phone, birthDate, email })
        setSaved(true)
        router.refresh()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'No se pudieron guardar tus datos.')
      }
    })
  }

  return (
    <div className="portal-shell">
      <header className="portal-topbar">
        <a className="portal-brand" href="/portal" aria-label="Pulso, inicio del portal">
          <span className="brand-mark"><Activity size={17} strokeWidth={2.6} /></span>
          <span>pulso<span className="brand-period">.</span></span>
        </a>
        <span className="portal-topbar-gym">{gym.name}</span>
        <div className="portal-account">
          <span className="portal-avatar" aria-hidden="true">{initials(member.name)}</span>
          <span className="portal-account-name"><strong>{member.name}</strong><small>Socio</small></span>
          <button type="button" className="portal-signout" onClick={signOut} disabled={isPending}>
            <LogOut size={14} /><span>Salir</span>
          </button>
        </div>
      </header>

      <main className="portal-main">
        <div className="portal-hero">
          <div>
            <span className="eyebrow">PORTAL DEL SOCIO · {gym.name.toUpperCase()}</span>
            <h1>Hola, {firstName(member.name)}.</h1>
            <p>
              {membership
                ? membership.status === 'active'
                  ? `Tu plan ${membership.planName} está vigente. Nos vemos en el gimnasio.`
                  : membership.status === 'upcoming'
                    ? `Tu plan ${membership.planName} comienza pronto.`
                    : membership.status === 'expired'
                      ? 'Tu membresía venció. Renueva en recepción para seguir entrenando.'
                      : membership.status === 'paused'
                        ? 'Tu membresía está pausada. Consulta con recepción.'
                        : 'Tu membresía fue cancelada. Consulta con recepción para volver.'
                : 'Aún no tienes una membresía registrada. Consulta con recepción.'}
            </p>
          </div>
          <span className="portal-hero-date"><Sparkles size={14} /> {capitalize(dayFormatter.format(new Date()))}</span>
        </div>

        <nav className="portal-tabs" role="tablist" aria-label="Secciones del portal">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'portal-tab portal-tab-active' : 'portal-tab'}
              onClick={() => { setTab(id); setError(null); setNotice(null) }}
            >
              <Icon size={15} /> {label}
              {id === 'pagos' && pendingPayments.length > 0 && <i aria-hidden="true" />}
            </button>
          ))}
        </nav>

        {(error || notice) && (
          <div className={error ? 'portal-feedback portal-feedback-error' : 'portal-feedback portal-feedback-ok'} role={error ? 'alert' : 'status'}>
            {error ? <AlertCircle size={15} /> : <Check size={15} />}
            <span>{error ?? notice}</span>
            <button type="button" aria-label="Cerrar aviso" onClick={() => { setError(null); setNotice(null) }}><X size={13} /></button>
          </div>
        )}

        {tab === 'inicio' && (
          <div className="portal-home">
            <div className="portal-home-top">
              <section className="portal-card portal-membership">
                <div className="portal-card-head">
                  <div>
                    <span className="eyebrow">TU MEMBRESÍA</span>
                    <h2>{membership ? membership.planName : 'Sin membresía'}</h2>
                  </div>
                  {membership && <span className={`portal-status portal-status-${membership.status}`}>{membershipLabels[membership.status]}</span>}
                </div>
                {membership ? (
                  <>
                    <p className="portal-membership-detail">{membership.planDescription || 'Acceso a las instalaciones y beneficios de tu plan.'}</p>
                    <div className="portal-progress" role="img" aria-label={`${membership.progress}% de tu membresía transcurrida`}>
                      <span style={{ width: `${membership.progress}%` }} />
                    </div>
                    <div className="portal-membership-dates">
                      <span><small>INICIO</small><strong>{formatDate(membership.startsOn)}</strong></span>
                      <span><small>VENCIMIENTO</small><strong>{formatDate(membership.endsOn)}</strong></span>
                      <span><small>{membership.status === 'active' ? 'TE QUEDAN' : 'ESTADO'}</small><strong>{membership.status === 'active' ? `${membership.daysLeft} días` : membershipLabels[membership.status]}</strong></span>
                    </div>
                  </>
                ) : (
                  <div className="portal-empty-inline">
                    <p>Cuando el gimnasio registre tu plan, aquí verás su avance y vigencia.</p>
                    <button type="button" onClick={() => setTab('clases')}>Ver clases disponibles <ArrowRight size={14} /></button>
                  </div>
                )}
              </section>

              {membership && (
                <PortalPass
                  membershipId={membership.id}
                  memberName={member.name}
                  startsOn={membership.startsOn}
                  endsOn={membership.endsOn}
                  active={membership.status === 'active'}
                />
              )}
            </div>

            <div className="portal-quick-grid">
              <button type="button" className="portal-quick" onClick={() => setTab('pagos')}>
                <span className="portal-quick-icon"><CreditCard size={17} /></span>
                <span><small>PAGOS PENDIENTES</small><strong>{pendingPayments.length ? formatMoney(pendingTotal, gym.currency) : 'Al día'}</strong></span>
                <ArrowRight size={15} />
              </button>
              <button type="button" className="portal-quick" onClick={() => setTab('clases')}>
                <span className="portal-quick-icon"><CalendarClock size={17} /></span>
                <span><small>PRÓXIMA RESERVA</small><strong>{nextBooking ? `${nextBooking.name} · ${dateTimeFormatter.format(new Date(nextBooking.startsAt))}` : 'Sin reservas'}</strong></span>
                <ArrowRight size={15} />
              </button>
              <div className="portal-quick">
                <span className="portal-quick-icon"><QrCode size={17} /></span>
                <span><small>ÚLTIMA VISITA</small><strong>{nextVisit ? shortDateFormatter.format(new Date(nextVisit.checkedAt)) : 'Aún sin visitas'}</strong></span>
              </div>
            </div>

            <div className="portal-home-bottom">
              <section className="portal-card">
                <div className="portal-card-head">
                  <div><span className="eyebrow">ACTIVIDAD</span><h2>Tus últimas visitas</h2></div>
                  <Clock3 size={17} />
                </div>
                {checkins.length ? (
                  <ul className="portal-activity">
                    {checkins.slice(0, 6).map(checkin => (
                      <li key={checkin.id}>
                        <span className="portal-activity-dot" aria-hidden="true" />
                        <span><strong>{capitalize(dayFormatter.format(new Date(checkin.checkedAt)))}</strong><small>Entrada registrada en recepción</small></span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="portal-empty">Todavía no registramos visitas con tu membresía actual.</p>}
              </section>

              <section className="portal-card portal-gym-card">
                <div className="portal-card-head">
                  <div><span className="eyebrow">TU GIMNASIO</span><h2>{gym.name}</h2></div>
                </div>
                <ul className="portal-gym-info">
                  {gym.address && <li><MapPin size={15} /><span>{gym.address}</span></li>}
                  {gym.phone && <li><Phone size={15} /><span>{gym.phone}</span></li>}
                  <li><Clock3 size={15} /><span>Lun–Vie {gym.openingHours.weekdays}<br />Fin de semana {gym.openingHours.weekends}</span></li>
                </ul>
                <p className="portal-gym-note">Para renovar o cambiar tu plan, acércate a recepción.</p>
              </section>
            </div>
          </div>
        )}

        {tab === 'clases' && (
          <section className="portal-section">
            <div className="portal-section-head">
              <div>
                <span className="eyebrow">AGENDA</span>
                <h2>Próximas clases</h2>
                <p>Reserva tu lugar con anticipación. Si la clase está llena, entras a la lista de espera.</p>
              </div>
              {!data.canBookClasses && (
                <span className="portal-banner"><AlertCircle size={14} /> Necesitas una membresía vigente para reservar.</span>
              )}
            </div>

            {sessions.length ? (
              <div className="portal-class-list">
                {sessions.map(session => (
                  <article key={session.id} className={`portal-class portal-cat-${session.category.toLowerCase()}`}>
                    <div className="portal-class-date">
                      <small>{weekdayShortFormatter.format(new Date(session.startsAt))}</small>
                      <strong>{dayNumberFormatter.format(new Date(session.startsAt))}</strong>
                      <span>{monthShortFormatter.format(new Date(session.startsAt))}</span>
                    </div>
                    <div className="portal-class-copy">
                      <div className="portal-class-title">
                        <strong>{session.name}</strong>
                        <span>{categoryLabels[session.category] ?? session.category}</span>
                      </div>
                      <small>{session.coach} · {session.durationMinutes} min · {session.availableSpots > 0 ? `${session.availableSpots} lugares` : 'Clase llena'}</small>
                    </div>
                    <div className="portal-class-action">
                      {session.reservation?.status === 'attended' ? (
                        <span className="portal-reservation portal-reservation-attended"><Check size={13} /> Asististe</span>
                      ) : session.reservation ? (
                        <>
                          <span className={`portal-reservation ${session.reservation.status === 'waitlist' ? 'portal-reservation-waitlist' : ''}`}>
                            {session.reservation.status === 'waitlist' ? 'En espera' : 'Reservado'}
                          </span>
                          <button
                            type="button"
                            className="portal-link-button"
                            disabled={isPending}
                            onClick={() => run(() => cancelPortalReservation(session.reservation!.id), 'Reserva cancelada.')}
                          >
                            Cancelar
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="portal-reserve"
                          disabled={isPending || !data.canBookClasses}
                          onClick={() => run(() => reservePortalClass(session.id), session.availableSpots > 0 ? 'Reserva confirmada.' : 'Te unimos a la lista de espera.')}
                        >
                          <Users size={14} /> {session.availableSpots > 0 ? 'Reservar' : 'Lista de espera'}
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="portal-empty-state">
                <CalendarDays size={22} />
                <strong>No hay clases programadas por ahora</strong>
                <p>Cuando el gimnasio publique nuevas clases, aparecerán aquí.</p>
              </div>
            )}
          </section>
        )}

        {tab === 'pagos' && (
          <section className="portal-section">
            <div className="portal-section-head">
              <div>
                <span className="eyebrow">TU CUENTA</span>
                <h2>Pagos y cuotas</h2>
                <p>Revisa lo que ya pagaste y lo que está pendiente. Los cobros se gestionan en recepción.</p>
              </div>
              {pendingPayments.length > 0 && (
                <span className="portal-banner portal-banner-warning"><AlertCircle size={14} /> {pendingPayments.length} pago{pendingPayments.length === 1 ? '' : 's'} pendiente{pendingPayments.length === 1 ? '' : 's'} por {formatMoney(pendingTotal, gym.currency)}</span>
              )}
            </div>

            {payments.length ? (
              <div className="portal-payments">
                <div className="portal-payments-head"><span>CONCEPTO</span><span>ESTADO</span><span>FECHA</span><span>MONTO</span></div>
                {payments.map(payment => <PaymentRow key={payment.id} payment={payment} currency={gym.currency} />)}
              </div>
            ) : (
              <div className="portal-empty-state">
                <CreditCard size={22} />
                <strong>Sin pagos registrados</strong>
                <p>Cuando se registre un cobro o una cuota, la verás en esta sección.</p>
              </div>
            )}
          </section>
        )}

        {tab === 'perfil' && (
          <section className="portal-section">
            <div className="portal-section-head">
              <div>
                <span className="eyebrow">TUS DATOS</span>
                <h2>Mi perfil</h2>
                <p>Mantén actualizado tu contacto para que el gimnasio pueda avisarte sobre tu membresía y tus clases.</p>
              </div>
            </div>

            <div className="portal-profile-grid">
              <form className="portal-card portal-profile-form" onSubmit={saveProfile}>
                <div className="portal-card-head">
                  <div><span className="eyebrow">CONTACTO</span><h2>Datos personales</h2></div>
                  {saved && <span className="portal-saved"><Check size={13} /> Guardado</span>}
                </div>
                <label htmlFor="portal-phone">WhatsApp
                  <input id="portal-phone" type="tel" value={phone} onChange={event => setPhone(event.target.value)} placeholder="+51 987 654 321" maxLength={22} />
                </label>
                <label htmlFor="portal-birth-date">Fecha de nacimiento
                  <input id="portal-birth-date" type="date" value={birthDate} max={new Date().toISOString().slice(0, 10)} onChange={event => setBirthDate(event.target.value)} />
                </label>
                <label htmlFor="portal-email">Correo electrónico
                  <input id="portal-email" type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="socio@correo.com" maxLength={254} />
                </label>
                <button type="submit" className="portal-reserve" disabled={isPending}>{isPending ? 'Guardando…' : 'Guardar cambios'}</button>
              </form>

              <div className="portal-card portal-account-card">
                <span className="eyebrow">TU CUENTA</span>
                <h2>Acceso al portal</h2>
                <p>Inicias sesión con <strong>{data.member.name}</strong>.</p>
                <div className="portal-account-row">
                  <span className="portal-avatar" aria-hidden="true">{initials(member.name)}</span>
                  <span><small>CUENTA VINCULADA</small><strong>{data.gym.name}</strong></span>
                </div>
                <ul className="portal-account-list">
                  <li><Check size={14} /> Tu cuenta está vinculada a este gimnasio.</li>
                  <li><Check size={14} /> Sólo tú puedes ver tu membresía y tus pagos.</li>
                  <li><Check size={14} /> Si cambias de gimnasio, pide un código nuevo.</li>
                </ul>
                <button type="button" className="portal-link-button" onClick={signOut} disabled={isPending}>
                  <LogOut size={13} /> Cerrar sesión
                </button>
              </div>
            </div>
          </section>
        )}
      </main>

      <footer className="portal-footer">
        <span>Pulso · Portal del socio</span>
        <span>{gym.name}</span>
      </footer>
    </div>
  )
}

function PaymentRow({ payment, currency }: { payment: PortalPayment; currency: string }) {
  const open = payment.status === 'pending' || payment.status === 'overdue'
  const date = payment.status === 'paid' && payment.paidAt
    ? new Date(payment.paidAt)
    : open && payment.dueDate
      ? new Date(`${payment.dueDate}T12:00:00Z`)
      : new Date(payment.createdAt)
  return (
    <div className="portal-payment-row">
      <span className="portal-payment-concept">
        <strong>{payment.description}</strong>
        <small>{methodLabels[payment.method] ?? payment.method}{payment.reference ? ` · ${payment.reference}` : ''}</small>
      </span>
      <span className={`portal-status portal-status-payment-${payment.status}`}>{paymentLabels[payment.status] ?? payment.status}</span>
      <span className="portal-payment-date">
        <small>{payment.status === 'paid' ? 'Pagado' : open ? 'Vence' : 'Registrado'}</small>
        <strong>{shortDateFormatter.format(date)}</strong>
      </span>
      <span className="portal-payment-amount">
        <strong>{formatMoney(payment.amount, currency)}</strong>
        {payment.amountPaid > 0 && open && <small>Abonado {formatMoney(payment.amountPaid, currency)}</small>}
      </span>
    </div>
  )
}
