'use client'

import { useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight, BadgeCheck, Ban, CalendarClock, Check, CircleAlert, CreditCard, Crown,
  Download, ExternalLink, FileText, LoaderCircle, RefreshCw, ShieldCheck, Sparkles, Users, Wallet, X,
} from 'lucide-react'
import {
  cancelBillingSubscription,
  chooseBillingPlan,
  confirmBillingInvoice,
  createBillingInvoice,
  disableCulqiAutoRenew,
  enableCulqiAutoRenew,
  listBillingInvoices,
  payBillingInvoiceWithCulqi,
  startBillingCheckout,
  startCulqiCheckout,
  syncBillingPayment,
  type BillingInvoiceRecord,
  type BillingOverview,
  type BillingTableQuery,
  type CulqiCheckoutSettings,
} from '@/app/actions/billing'
import {
  SAAS_PLANS, billingInvoiceStatusLabel, billingStatusLabel, formatPlanPrice,
  type BillingStatus,
} from '@/lib/billing'
import Pagination, { TableSort, type SortOption } from '@/components/pagination'
import { usePagedTable } from '@/components/use-paged-table'
import type { TableResult } from '@/lib/pagination'
import ConfirmDialog from '@/components/confirm-dialog'

type CulqiToken = { id?: string }
type CulqiError = { user_message?: string; merchant_message?: string; type?: string }
type CulqiInstance = {
  publicKey?: string
  token?: CulqiToken | null
  error?: CulqiError | null
  settings: (value: Record<string, unknown>) => void
  options: (value: Record<string, unknown>) => void
  open: () => void
  close: () => void
}

declare global {
  interface Window {
    Culqi?: CulqiInstance
    culqi?: () => void
  }
}

let culqiScript: Promise<void> | null = null

/** Carga el checkout de Culqi una sola vez, sin bloquear el panel. */
function loadCulqiScript() {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Culqi sólo está disponible en el navegador.'))
  }
  if (window.Culqi) return Promise.resolve()
  if (culqiScript) return culqiScript

  culqiScript = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://js.culqi.com/checkout-js'
    script.async = true
    script.onload = () => {
      if (window.Culqi) {
        resolve()
      } else {
        culqiScript = null
        reject(new Error('Culqi no se inicializó correctamente. Inténtalo de nuevo.'))
      }
    }
    script.onerror = () => {
      culqiScript = null
      reject(new Error('No pudimos cargar el checkout de Culqi. Revisa tu conexión e inténtalo de nuevo.'))
    }
    document.body.appendChild(script)
  })
  return culqiScript
}


const dateFormatter = new Intl.DateTimeFormat('es-PE', {
  day: '2-digit',
  month: 'long',
  year: 'numeric',
  timeZone: 'America/Lima',
})

function formatDate(value: string | null) {
  if (!value) return 'Sin fecha'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Sin fecha' : dateFormatter.format(date)
}

function formatPeriod(start: string, end: string) {
  return `${new Intl.DateTimeFormat('es-PE', { day: '2-digit', month: 'short', timeZone: 'UTC' }).format(new Date(`${start}T12:00:00Z`))} — ${new Intl.DateTimeFormat('es-PE', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${end}T12:00:00Z`))}`
}

function statusClass(status: BillingStatus) {
  if (status === 'active') return 'billing-status-active'
  if (status === 'trialing') return 'billing-status-trial'
  if (status === 'past_due') return 'billing-status-warning'
  return 'billing-status-neutral'
}

function providerLabel(provider: string | null) {
  if (provider === 'culqi') return 'Culqi'
  if (provider === 'mercadopago') return 'Mercado Pago'
  return provider ?? 'Pago manual'
}

function paymentMethodLabel(method: string | null) {
  if (!method) return ''
  if (method === 'yape') return 'Yape'
  if (method === 'card' || method === 'tarjeta') return 'Tarjeta'
  if (method === 'account_money' || method === 'mercadopago') return 'Saldo'
  return method
}

function cardBrandLabel(brand: string | null) {
  if (!brand) return 'Tarjeta'
  const normalized = brand.trim().toLowerCase()
  if (normalized.includes('visa')) return 'Visa'
  if (normalized.includes('master')) return 'Mastercard'
  if (normalized.includes('amex') || normalized.includes('american')) return 'American Express'
  if (normalized.includes('diners')) return 'Diners Club'
  return brand
}

function paymentReturnMessage(value: string | null) {
  if (value === 'exitoso') return 'Pago recibido. Estamos confirmando la transacción con la pasarela; la factura se actualizará en segundos.'
  if (value === 'pendiente') return 'Tu pago quedó en proceso. Te avisaremos aquí cuando la pasarela lo confirme.'
  if (value === 'fallido') return ''
  return ''
}

const INVOICE_SORTS: readonly SortOption[] = [
  { value: 'createdAt', label: 'Más reciente' },
  { value: 'dueDate', label: 'Vencimiento' },
  { value: 'amount', label: 'Monto' },
  { value: 'status', label: 'Estado' },
]

export default function BillingCenter({
  initialOverview,
  initialInvoices,
  paymentReturn = null,
  paymentId = null,
}: {
  initialOverview: BillingOverview
  initialInvoices: TableResult<BillingInvoiceRecord>
  paymentReturn?: string | null
  paymentId?: string | null
}) {
  const [overview, setOverview] = useState(initialOverview)
  const [busy, setBusy] = useState<string | null>(null)
  const [pendingConfirm, setPendingConfirm] = useState<'cancel' | 'autorenew-off' | null>(null)
  const [error, setError] = useState(paymentReturn === 'fallido'
    ? 'El pago no se completó. Puedes intentarlo de nuevo o elegir otro medio de pago.'
    : '')
  const [notice, setNotice] = useState(paymentReturnMessage(paymentReturn))
  const [autoOpen, setAutoOpen] = useState(false)
  const [autoAddress, setAutoAddress] = useState(initialOverview.gymAddress ?? '')
  const [autoCity, setAutoCity] = useState('')
  const [autoPhone, setAutoPhone] = useState(initialOverview.gymPhone ?? '')
  const [autoTerms, setAutoTerms] = useState(false)
  const syncAttempted = useRef(false)
  const { result: invoicePageData, query: invoiceQuery, patch: patchInvoices, setPage: setInvoicePage, setSort: setInvoiceSort, reload: reloadInvoices } = usePagedTable<BillingInvoiceRecord, BillingTableQuery>(initialInvoices, listBillingInvoices, { page: 1, pageSize: initialInvoices.pageSize, sort: 'createdAt', direction: 'desc', search: '' })
  const isTrialing = overview.status === 'trialing'
  const isCanceled = overview.status === 'canceled'
  const pendingInvoice = overview.invoices.find(invoice => invoice.status === 'pending')
  const paying = busy === 'checkout' || busy === 'charge'
  const onlineLabel = overview.gatewayProvider === 'culqi' ? 'Pagar con Culqi' : 'Pagar en línea'


  // Al volver del checkout conciliamos con la API del proveedor aunque el
  // webhook todavía no haya llegado. Es idempotente y nunca activa una factura
  // ajena al gimnasio.
  useEffect(() => {
    if (!paymentId || syncAttempted.current) return
    syncAttempted.current = true
    let cancelled = false
    setBusy(current => current ?? 'sync')
    void (async () => {
      try {
        const result = await syncBillingPayment(paymentId)
        if (cancelled) return
        setOverview(result.overview)
        reloadInvoices()
        if (result.matched) {
          const confirmed = result.overview.status === 'active' && !result.overview.hasPendingInvoice
          setNotice(confirmed
            ? 'Pago confirmado. Tu suscripción está activa y la factura quedó registrada.'
            : 'Consultamos el pago. Si todavía figura en proceso, se actualizará automáticamente cuando la pasarela lo confirme.')
        }
      } catch {
        // El webhook sigue siendo la fuente de verdad; no interrumpimos la página.
      } finally {
        if (!cancelled) setBusy(current => (current === 'sync' ? null : current))
      }
    })()
    return () => { cancelled = true }
  }, [paymentId])

  async function run(key: string, action: () => Promise<BillingOverview>, message: string) {
    setBusy(key)
    setError('')
    setNotice('')
    try {
      const next = await action()
      setOverview(next)
      reloadInvoices()
      setNotice(message)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No pudimos actualizar tu suscripción.')
    } finally {
      setBusy(null)
    }
  }

  function choosePlan(planId: string) {
    return run(`plan-${planId}`, () => chooseBillingPlan(planId), isTrialing
      ? 'Plan elegido. Se cobrará cuando termine tu prueba.'
      : 'Solicitud registrada. Confirma el pago para aplicar el nuevo plan.')
  }

  function activateNow() {
    return run(
      'activate',
      () => createBillingInvoice(),
      isCanceled
        ? 'Factura de reactivación generada. Completa el pago para volver a operar.'
        : 'Factura generada. Confirma el pago para activar tu plan.',
    )
  }

  function payInvoice(invoice: BillingInvoiceRecord) {
    return run(`invoice-${invoice.id}`, () => confirmBillingInvoice(invoice.id), 'Pago confirmado. Tu suscripción está activa.')
  }

  async function payOnline() {
    if (overview.gatewayProvider === 'culqi' && overview.culqiPublicKey) {
      return payWithCulqi()
    }
    return payWithMercadoPago()
  }

  async function payWithMercadoPago() {
    setBusy('checkout')
    setError('')
    setNotice('')
    try {
      const { checkoutUrl } = await startBillingCheckout()
      window.location.assign(checkoutUrl)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No pudimos abrir el pago con Mercado Pago.')
      setBusy(null)
    }
  }

  async function payWithCulqi() {
    setBusy('checkout')
    setError('')
    setNotice('')
    try {
      const settings = await startCulqiCheckout()
      setOverview(settings.overview)
      reloadInvoices()
      await loadCulqiScript()
      const culqi = window.Culqi
      if (!culqi) throw new Error('No pudimos abrir el checkout de Culqi.')

      culqi.publicKey = settings.publicKey
      // Limpia restos de un intento anterior antes de abrir el modal.
      culqi.token = null
      culqi.error = null
      culqi.settings({
        title: 'Pulso',
        currency: settings.currency,
        description: settings.description,
        amount: settings.amountCents,
        order: settings.reference,
      })
      culqi.options({
        lang: 'auto',
        installments: false,
        modal: true,
        paymentMethods: {
          tarjeta: true,
          yape: true,
          billetera: false,
          bancaMovil: false,
          agente: false,
          cuotealo: false,
        },
        paymentMethodsSort: ['tarjeta', 'yape'],
      })
      window.culqi = () => {
        const tokenId = culqi.token?.id
        const culqiError = culqi.error
        culqi.close()
        if (tokenId) {
          void chargeCulqiToken(settings, tokenId)
        } else {
          setBusy(null)
          if (culqiError) {
            setError(culqiError.user_message || culqiError.merchant_message || 'El pago no se completó.')
          }
        }
      }
      culqi.open()
      setBusy(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No pudimos abrir el pago con Culqi.')
      setBusy(null)
    }
  }

  async function chargeCulqiToken(settings: CulqiCheckoutSettings, tokenId: string) {
    setBusy('charge')
    setError('')
    setNotice('')
    try {
      const result = await payBillingInvoiceWithCulqi({ invoiceId: settings.invoiceId, tokenId })
      setOverview(result.overview)
      if (result.status === 'failed') setError(result.message)
      else setNotice(result.message)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No pudimos procesar el pago con Culqi.')
    } finally {
      setBusy(null)
    }
  }

  function cancelPlan() {
    setPendingConfirm('cancel')
  }

  function stopAutoRenew() {
    setPendingConfirm('autorenew-off')
  }

  function confirmPendingAction() {
    const action = pendingConfirm
    setPendingConfirm(null)
    if (action === 'cancel') {
      return run('cancel', () => cancelBillingSubscription(), 'Suscripción cancelada. Puedes reactivarla cuando quieras.')
    }
    if (action === 'autorenew-off') {
      return run('autorenew-off', () => disableCulqiAutoRenew(), 'Cobro automático desactivado. No se harán nuevos cargos automáticos.')
    }
  }

  /** Abre el modal de Culqi en modo tarjeta para guardarla sin cobrar ahora. */
  async function startAutoRenew() {
    setError('')
    setNotice('')
    if (!overview.autoRenew.canEnable) return
    if (!autoTerms) {
      setError('Acepta los términos del cobro automático para continuar.')
      return
    }
    if (autoCity.trim().length < 2) {
      setError('Ingresa la ciudad de facturación de la tarjeta.')
      return
    }
    const publicKey = overview.culqiPublicKey
    if (!publicKey) {
      setError('El cobro automático todavía no está habilitado.')
      return
    }

    setBusy('autorenew')
    try {
      await loadCulqiScript()
      const culqi = window.Culqi
      if (!culqi) throw new Error('No pudimos abrir el formulario de tarjeta de Culqi.')

      culqi.publicKey = publicKey
      culqi.token = null
      culqi.error = null
      culqi.settings({
        title: 'Pulso · cobro automático',
        currency: 'PEN',
        description: `Renovación de ${overview.gymName}`.slice(0, 80),
        amount: Math.round(overview.plan.price * 100),
        order: `auto-${Date.now()}`,
      })
      culqi.options({
        lang: 'auto',
        installments: false,
        modal: true,
        paymentMethods: {
          tarjeta: true,
          yape: false,
          billetera: false,
          bancaMovil: false,
          agente: false,
          cuotealo: false,
        },
        paymentMethodsSort: ['tarjeta'],
      })
      window.culqi = () => {
        const tokenId = culqi.token?.id
        const culqiError = culqi.error
        culqi.close()
        if (tokenId) {
          void saveAutoRenewToken(tokenId)
        } else {
          setBusy(null)
          if (culqiError) {
            setError(culqiError.user_message || culqiError.merchant_message || 'No pudimos registrar la tarjeta.')
          }
        }
      }
      culqi.open()
      setBusy(null)
    } catch (caught) {
      setBusy(null)
      setError(caught instanceof Error ? caught.message : 'No pudimos abrir el formulario de tarjeta de Culqi.')
    }
  }

  async function saveAutoRenewToken(tokenId: string) {
    setBusy('autorenew-save')
    setError('')
    setNotice('')
    try {
      const next = await enableCulqiAutoRenew({
        tokenId,
        tyc: true,
        address: autoAddress,
        city: autoCity,
        phone: autoPhone,
      })
      setOverview(next)
      setAutoOpen(false)
      setAutoTerms(false)
      setNotice('Cobro automático activado. Culqi cobrará tu plan en la próxima renovación y la factura se marcará pagada.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No pudimos activar el cobro automático.')
    } finally {
      setBusy(null)
    }
  }

  return <div className="billing-center">
    <header className="billing-page-heading">
      <div>
        <div className="eyebrow">PLAN Y FACTURACIÓN</div>
        <h1>Tu suscripción</h1>
        <p>Controla el plan de tu gimnasio, revisa el consumo y mantén tus facturas al día.</p>
      </div>
      <span className={`billing-status ${statusClass(overview.status)}`}>{billingStatusLabel(overview.status)}</span>
    </header>

    {notice && <div className="billing-notice" role="status"><Check size={15} />{notice}{paymentReturn && paymentReturn !== 'fallido' && <button type="button" className="billing-notice-refresh" onClick={() => window.location.reload()}>Actualizar estado</button>}<button type="button" onClick={() => setNotice('')} aria-label="Cerrar aviso"><X size={14} /></button></div>}
    {error && <div className="billing-error" role="alert"><CircleAlert size={15} />{error}<button type="button" onClick={() => setError('')} aria-label="Cerrar error"><X size={14} /></button></div>}

    {overview.gate.level !== 'ok' && (
      <div className={`billing-gate-alert billing-gate-${overview.gate.level}`} role="status">
        <CircleAlert size={16} />
        <div><strong>{overview.gate.title}</strong><span>{overview.gate.message}</span></div>
        {overview.gate.level === 'restricted' && <a href="/api/billing/export?type=socios" className="billing-gate-export"><Download size={13} /> Exportar socios</a>}
      </div>
    )}

    <section className={`billing-hero ${isTrialing ? 'billing-hero-trial' : ''}`}>
      <div className="billing-hero-copy">
        <div className="billing-hero-eyebrow"><Sparkles size={14} />{isTrialing ? 'PRUEBA EN CURSO' : isCanceled ? 'SUSCRIPCIÓN CANCELADA' : 'PLAN ACTUAL'}</div>
        <div className="billing-hero-title">
          <h2>{overview.plan.name}</h2>
          {overview.plan.recommended && <span className="billing-recommended-badge"><Crown size={12} /> Recomendado</span>}
        </div>
        <p className="billing-hero-price">{formatPlanPrice(overview.plan.price, overview.plan.currency)} <small>/ mes</small></p>
        <p className="billing-hero-detail">
          {isTrialing
            ? overview.daysLeft > 0
              ? `Te quedan ${overview.daysLeft} ${overview.daysLeft === 1 ? 'día' : 'días'} de prueba. Termina el ${formatDate(overview.deadline)}.`
              : 'Tu prueba terminó. Genera una factura y paga para seguir operando con normalidad.'
            : overview.status === 'active'
              ? overview.autoRenew.enabled
                ? `Tu plan se renueva el ${formatDate(overview.deadline)}.`
                : `Tu plan vence el ${formatDate(overview.deadline)}. Genera una factura para renovarlo.`
              : overview.status === 'past_due'
                ? pendingInvoice ? 'Tienes una factura pendiente.' : 'Tu período terminó. Genera una factura para continuar.'
                : 'Tu suscripción está cancelada. Elige un plan para reactivarla.'}
        </p>
      </div>
      <div className="billing-hero-side">
        {isTrialing && (
          <div className="billing-trial-meter"><span>Días de prueba restantes</span><strong>{overview.daysLeft}</strong><div className="billing-progress"><i style={{ width: `${Math.min(100, Math.max(4, overview.daysLeft / 14 * 100))}%` }} /></div></div>
        )}
        <div className="billing-hero-actions">
          {isTrialing && !overview.hasPendingInvoice && <button type="button" className="billing-primary" disabled={busy === 'activate'} onClick={activateNow}>{busy === 'activate' ? <LoaderCircle size={15} className="billing-spinner" /> : <CreditCard size={15} />} Activar plan ahora</button>}
          {pendingInvoice && overview.gatewayEnabled && <button type="button" className="billing-primary" disabled={paying} onClick={payOnline}>{paying ? <LoaderCircle size={15} className="billing-spinner" /> : <Wallet size={15} />} {onlineLabel}</button>}
          {pendingInvoice && overview.manualConfirmationEnabled && <button type="button" className="billing-secondary" disabled={busy === `invoice-${pendingInvoice.id}`} onClick={() => payInvoice(pendingInvoice)}>{busy === `invoice-${pendingInvoice.id}` ? <LoaderCircle size={15} className="billing-spinner" /> : <Check size={15} />} Registrar pago manual</button>}
          {!isTrialing && !overview.hasPendingInvoice && <button type="button" className="billing-secondary" disabled={busy === 'activate'} onClick={activateNow}>{busy === 'activate' ? <LoaderCircle size={15} className="billing-spinner" /> : <FileText size={15} />} {isCanceled ? 'Generar factura de reactivación' : 'Generar factura'}</button>}
          {pendingInvoice && <a className="billing-secondary" href="#facturas">Ver factura pendiente <ArrowUpRight size={14} /></a>}
          {!isCanceled && <button type="button" className="billing-cancel" disabled={busy === 'cancel'} onClick={cancelPlan}>{busy === 'cancel' ? 'Cancelando…' : <><Ban size={12} /> Cancelar suscripción</>}</button>}
        </div>
      </div>
    </section>

    {overview.gatewayEnabled
      ? <div className="billing-gateway-note billing-gateway-live">
          <ShieldCheck size={15} />
          <span>{overview.gatewayProvider === 'culqi'
            ? 'Pagos protegidos con Culqi. Acepta tarjeta y Yape; la factura se activa automáticamente cuando el cobro es aprobado.'
            : 'Pagos protegidos con Mercado Pago. La factura se activa automáticamente cuando el pago es aprobado.'}</span>
          {overview.gatewayProvider === 'culqi' && overview.mercadopagoEnabled && pendingInvoice && (
            <button type="button" className="billing-gateway-alt" disabled={paying} onClick={payWithMercadoPago}>
              {paying ? <LoaderCircle size={12} className="billing-spinner" /> : <ExternalLink size={12} />} Usar Mercado Pago
            </button>
          )}
        </div>
      : <div className="billing-gateway-note"><Wallet size={15} /><span>El pago en línea todavía no está habilitado para este gimnasio. {overview.manualConfirmationEnabled ? 'Puedes registrar el pago manualmente desde la factura.' : 'Contacta a soporte para coordinar el cobro.'}</span></div>}

    {overview.gatewayProvider === 'culqi' && (
      <section className={`surface billing-autorenew ${overview.autoRenew.enabled ? 'billing-autorenew-on' : ''}`}>
        <div className="billing-autorenew-head">
          <div className="billing-autorenew-title">
            <span className="billing-autorenew-icon"><RefreshCw size={16} /></span>
            <div>
              <div className="eyebrow">COBRO AUTOMÁTICO</div>
              <h2>Renueva sin interrupciones</h2>
              <p>Guarda una tarjeta y deja que Culqi cobre tu plan cada mes. La factura se marca pagada automáticamente.</p>
            </div>
          </div>
          {overview.autoRenew.enabled && <span className="billing-autorenew-badge"><ShieldCheck size={12} /> Activo</span>}
        </div>

        {overview.autoRenew.enabled ? (
          <div className="billing-autorenew-active">
            <div className="billing-saved-card">
              <div className="billing-saved-card-visual">
                <CreditCard size={19} />
                <span>{cardBrandLabel(overview.autoRenew.cardBrand)}</span>
                <strong>•••• {overview.autoRenew.cardLast4 ?? '••••'}</strong>
              </div>
              <div className="billing-saved-card-meta">
                <span className="billing-saved-card-status"><Check size={12} /> {overview.autoRenew.statusLabel}</span>
                <small><CalendarClock size={12} /> {overview.autoRenew.nextChargeAt
                  ? `Próximo cobro: ${formatDate(overview.autoRenew.nextChargeAt)}`
                  : 'Culqi confirmará la fecha del próximo cobro.'}</small>
              </div>
            </div>
            <button type="button" className="billing-autorenew-off" disabled={busy === 'autorenew-off'} onClick={stopAutoRenew}>
              {busy === 'autorenew-off' ? <LoaderCircle size={13} className="billing-spinner" /> : <Ban size={13} />} Desactivar cobro automático
            </button>
          </div>
        ) : overview.autoRenew.canEnable ? (
          autoOpen ? (
            <div className="billing-autorenew-form">
              <p className="billing-autorenew-note"><CircleAlert size={13} /> No se hará ningún cargo ahora. Culqi guardará la tarjeta y cobrará en la fecha de tu próxima renovación.</p>
              <div className="billing-autorenew-fields">
                <label>
                  <span>Dirección de facturación</span>
                  <input value={autoAddress} onChange={event => setAutoAddress(event.target.value)} placeholder="Av. Los Álamos 123" autoComplete="street-address" />
                </label>
                <label>
                  <span>Ciudad</span>
                  <input value={autoCity} onChange={event => setAutoCity(event.target.value)} placeholder="Lima" autoComplete="address-level2" />
                </label>
                <label>
                  <span>Teléfono</span>
                  <input value={autoPhone} onChange={event => setAutoPhone(event.target.value)} placeholder="999 999 999" inputMode="tel" autoComplete="tel" />
                </label>
              </div>
              <label className="billing-autorenew-terms">
                <input type="checkbox" checked={autoTerms} onChange={event => setAutoTerms(event.target.checked)} />
                <span>Acepto que Culqi guarde mi tarjeta y cobre automáticamente el importe del plan en cada renovación. Puedo desactivarlo cuando quiera.</span>
              </label>
              <div className="billing-autorenew-actions">
                <button type="button" className="billing-primary" disabled={busy === 'autorenew' || busy === 'autorenew-save'} onClick={startAutoRenew}>
                  {busy === 'autorenew' || busy === 'autorenew-save' ? <LoaderCircle size={14} className="billing-spinner" /> : <CreditCard size={14} />} Registrar tarjeta y activar
                </button>
                <button type="button" className="billing-secondary" disabled={busy === 'autorenew' || busy === 'autorenew-save'} onClick={() => setAutoOpen(false)}>Cancelar</button>
              </div>
            </div>
          ) : (
            <div className="billing-autorenew-cta">
              <div className="billing-autorenew-benefits">
                <span><Check size={12} /> Cobro mensual automático</span>
                <span><Check size={12} /> Factura marcada como pagada</span>
                <span><Check size={12} /> Sin interrupciones del servicio</span>
              </div>
              <button type="button" className="billing-primary" onClick={() => setAutoOpen(true)}><CreditCard size={14} /> Activar cobro automático</button>
            </div>
          )
        ) : (
          <p className="billing-autorenew-hint">
            {isTrialing
              ? 'Primero paga tu primera factura; después podrás programar las renovaciones automáticas.'
              : overview.status === 'past_due'
                ? 'Paga la factura pendiente para activar el cobro automático de las siguientes renovaciones.'
                : overview.status === 'canceled'
                  ? 'Reactiva tu plan para activar el cobro automático.'
                  : 'El cobro automático está disponible sólo con una suscripción activa en soles peruanos.'}
          </p>
        )}
      </section>
    )}

    <section className="billing-usage-grid" aria-label="Consumo del plan">
      <article className="surface billing-usage-card">
        <div className="billing-usage-top"><span className="billing-usage-icon"><Users size={17} /></span><span>Socios registrados</span></div>
        <strong>{overview.counts.members.toLocaleString('es-PE')}<small> / {overview.counts.memberLimit.toLocaleString('es-PE')}</small></strong>
        <div className="billing-progress"><i className={overview.counts.memberPercent >= 90 ? 'billing-progress-warn' : ''} style={{ width: `${overview.counts.memberPercent}%` }} /></div>
        <p>{overview.counts.memberPercent >= 90 ? 'Estás cerca del límite de tu plan.' : 'Tienes espacio para seguir sumando socios.'}</p>
      </article>
      <article className="surface billing-usage-card">
        <div className="billing-usage-top"><span className="billing-usage-icon billing-usage-icon-blue"><BadgeCheck size={17} /></span><span>Cuentas de equipo</span></div>
        <strong>{overview.counts.staff.toLocaleString('es-PE')}<small> / {overview.counts.staffLimit.toLocaleString('es-PE')}</small></strong>
        <div className="billing-progress"><i className={overview.counts.staffPercent >= 90 ? 'billing-progress-warn' : ''} style={{ width: `${overview.counts.staffPercent}%` }} /></div>
        <p>{overview.counts.staffPercent >= 90 ? 'Amplía tu plan para invitar más personas.' : 'Tu equipo tiene accesos disponibles.'}</p>
      </article>
    </section>

    <section className="surface billing-export-section">
      <div className="billing-section-head">
        <div><div className="eyebrow">TUS DATOS</div><h2>Exporta tu información</h2><p>Descarga una copia de tu operación cuando la necesites. Sigue disponible incluso si tu suscripción está restringida.</p></div>
      </div>
      <div className="billing-export-grid">
        <a className="billing-export-card" href="/api/billing/export?type=socios" download>
          <span className="billing-export-icon"><Users size={17} /></span>
          <span className="billing-export-copy"><strong>Socios</strong><small>Directorio con contacto, estado y fecha de alta.</small></span>
          <Download size={14} />
        </a>
        <a className="billing-export-card" href="/api/billing/export?type=pagos" download>
          <span className="billing-export-icon billing-export-icon-blue"><Wallet size={17} /></span>
          <span className="billing-export-copy"><strong>Pagos</strong><small>Cobros, métodos, vencimientos y referencias.</small></span>
          <Download size={14} />
        </a>
        <a className="billing-export-card" href="/api/billing/export?type=facturas" download>
          <span className="billing-export-icon billing-export-icon-violet"><FileText size={17} /></span>
          <span className="billing-export-copy"><strong>Facturas del SaaS</strong><small>Historial de tu plan con estados y comprobantes.</small></span>
          <Download size={14} />
        </a>
      </div>
    </section>

    <section className="surface billing-plans-section">
      <div className="billing-section-head">
        <div><div className="eyebrow">PLANES DISPONIBLES</div><h2>Elige el ritmo de tu gimnasio</h2><p>{isTrialing ? 'Puedes cambiar de plan durante la prueba sin cargo inmediato.' : 'El cambio se aplica cuando se confirma el pago de la factura.'}</p></div>
      </div>
      <div className="billing-plan-grid">
        {SAAS_PLANS.map(plan => {
          const isCurrent = overview.plan.id === plan.id
          const hasPendingForPlan = overview.invoices.some(invoice => invoice.status === 'pending' && invoice.planId === plan.id)
          return <article key={plan.id} className={`billing-plan-card ${plan.recommended ? 'billing-plan-featured' : ''} ${isCurrent ? 'billing-plan-current' : ''}`}>
            <div className="billing-plan-top">
              <div><span className="billing-plan-name">{plan.name}</span><p>{plan.tagline}</p></div>
              {isCurrent && <span className="billing-plan-chip">Actual</span>}
              {!isCurrent && plan.recommended && <span className="billing-plan-chip billing-plan-chip-featured">Recomendado</span>}
            </div>
            <div className="billing-plan-price">{formatPlanPrice(plan.price, plan.currency)}<small> / mes</small></div>
            <ul>{plan.features.map(feature => <li key={feature}><Check size={13} />{feature}</li>)}</ul>
            <button type="button" className={`billing-plan-action ${plan.recommended ? 'billing-plan-action-featured' : ''}`} disabled={isCurrent || busy === `plan-${plan.id}`} onClick={() => choosePlan(plan.id)}>
              {isCurrent ? 'Plan actual' : hasPendingForPlan ? 'Pago pendiente' : isTrialing ? 'Elegir para después' : 'Cambiar a este plan'}
            </button>
          </article>
        })}
      </div>
    </section>

    <section id="facturas" className="surface billing-invoices">
      <div className="billing-section-head">
        <div><div className="eyebrow">HISTORIAL</div><h2>Facturas</h2><p>Los pagos en línea se concilian automáticamente. La confirmación manual queda como respaldo autorizado.</p></div>
        <div className="cash-history-tools">
          <input className="cash-history-search" aria-label="Buscar factura" placeholder="Buscar referencia, plan o estado" value={invoiceQuery.search ?? ''} onChange={e => patchInvoices({ search: e.target.value })} />
          <TableSort value={invoiceQuery.sort ?? 'createdAt'} direction={invoiceQuery.direction === 'asc' ? 'asc' : 'desc'} options={INVOICE_SORTS} onChange={({value,direction}) => setInvoiceSort(value,direction)} />
          <span className="billing-invoice-count">{invoicePageData.total} {invoicePageData.total === 1 ? 'factura' : 'facturas'}</span>
        </div>
      </div>
      {invoicePageData.items.length === 0
        ? <div className="billing-empty"><FileText size={22} /><strong>{(invoiceQuery.search ?? '') ? 'No hay facturas para esa búsqueda' : 'Aún no hay facturas'}</strong><p>{(invoiceQuery.search ?? '') ? 'Prueba con otra referencia, plan o estado.' : 'Al activar tu plan o terminar la prueba se generará la primera factura.'}</p></div>
        : <div className="billing-invoice-table">
            <div className="billing-invoice-head"><span>REFERENCIA</span><span>PLAN</span><span>PERÍODO</span><span>MONTO</span><span>ESTADO</span><span>ACCIÓN</span></div>
            {invoicePageData.items.map(invoice => <div key={invoice.id} className="billing-invoice-row">
              <span className="billing-invoice-ref" data-label="Referencia">
                <strong>{invoice.reference}</strong>
                <small>{formatDate(invoice.createdAt)}</small>
                {invoice.provider && <small className="billing-invoice-provider">{providerLabel(invoice.provider)}{invoice.paymentMethod ? ` · ${paymentMethodLabel(invoice.paymentMethod)}` : ''}</small>}
              </span>
              <span data-label="Plan">{invoice.planName}</span>
              <span className="billing-invoice-period" data-label="Período">{formatPeriod(invoice.periodStart, invoice.periodEnd)}</span>
              <span className="billing-invoice-amount" data-label="Monto">{formatPlanPrice(invoice.amount, invoice.currency)}</span>
              <span className={`billing-invoice-status billing-invoice-${invoice.status}`} data-label="Estado">{billingInvoiceStatusLabel(invoice.status)}</span>
              <span className="billing-invoice-actions" data-label="Acciones">
                {invoice.status === 'pending' && <>
                  {overview.gatewayEnabled && <button type="button" className="billing-online-button" disabled={paying} onClick={payOnline}>{paying ? <LoaderCircle size={12} className="billing-spinner" /> : <ExternalLink size={12} />} {onlineLabel}</button>}
                  {overview.manualConfirmationEnabled && <button type="button" className="billing-pay-button" disabled={busy === `invoice-${invoice.id}`} onClick={() => payInvoice(invoice)}>{busy === `invoice-${invoice.id}` ? <LoaderCircle size={13} className="billing-spinner" /> : <Check size={13} />} Confirmar manual</button>}
                  {!overview.gatewayEnabled && !overview.manualConfirmationEnabled && <span className="billing-invoice-muted">Pago en línea no disponible</span>}
                </>}
                {(invoice.status === 'paid' || invoice.status === 'refunded') && <a className="billing-receipt-link" href={`/api/billing/invoices/${invoice.id}/receipt`}><Download size={12} /> Comprobante</a>}
                {invoice.status === 'paid' && <span className="billing-invoice-muted">{formatDate(invoice.paidAt)}</span>}
                {invoice.status === 'void' && <span className="billing-invoice-muted">Sin acción</span>}
              </span>
            </div>)}
          </div>}
      <Pagination page={invoicePageData.page} pageCount={invoicePageData.pageCount} total={invoicePageData.total} pageSize={invoicePageData.pageSize} onPageChange={setInvoicePage} onPageSizeChange={pageSize => patchInvoices({ pageSize })} noun="facturas" />
    </section>

    <p className="billing-footnote">Los importes se muestran en soles peruanos (PEN). Si necesitas una factura tributaria o tienes un problema con un cobro, contacta al soporte de Pulso.</p>
    <ConfirmDialog
      open={pendingConfirm !== null}
      title={pendingConfirm === 'cancel' ? 'Cancelar suscripción' : 'Desactivar cobro automático'}
      description={pendingConfirm === 'cancel'
        ? 'Se anularán las facturas pendientes y se bloquearán nuevas altas hasta que reactives un plan. Tus datos se conservan.'
        : 'Tu plan seguirá activo hasta el final del período pagado y no se harán nuevos cargos.'}
      confirmLabel={pendingConfirm === 'cancel' ? 'Sí, cancelar suscripción' : 'Sí, desactivar'}
      busy={busy === 'cancel' || busy === 'autorenew-off'}
      onConfirm={confirmPendingAction}
      onCancel={() => setPendingConfirm(null)}
    />
  </div>
}
