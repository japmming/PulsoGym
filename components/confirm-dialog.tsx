'use client'

import { useRef } from 'react'
import { useDialogA11y } from '@/lib/use-dialog-a11y'

/** Confirmación accesible en reemplazo de window.confirm. */
export default function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean
  title: string
  description: string
  confirmLabel?: string
  cancelLabel?: string
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const dialogRef = useRef<HTMLElement>(null)
  useDialogA11y(open, dialogRef, onCancel)
  if (!open) return null

  return (
    <div className="confirm-dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onCancel() }}>
      <section className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title" aria-describedby="confirm-dialog-description" ref={dialogRef} tabIndex={-1}>
        <h2 id="confirm-dialog-title">{title}</h2>
        <p id="confirm-dialog-description">{description}</p>
        <div className="confirm-dialog-actions">
          <button type="button" className="payment-action" disabled={busy} onClick={onCancel}>{cancelLabel}</button>
          <button type="button" className="add-member-button payment-danger-button" disabled={busy} onClick={onConfirm}>{busy ? 'Procesando…' : confirmLabel}</button>
        </div>
      </section>
    </div>
  )
}
