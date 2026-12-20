/** Construye un enlace wa.me sin enviar nada automáticamente. */

export function whatsappHref(phone: string | null | undefined, message: string) {
  const digits = (phone ?? '').replace(/\D/g, '')
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`
}
