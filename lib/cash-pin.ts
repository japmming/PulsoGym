import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'

const SCRYPT_KEY_LENGTH = 64

function scrypt(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scryptCallback(password.normalize('NFKC'), salt, SCRYPT_KEY_LENGTH, {
      N: 16_384,
      r: 16,
      p: 1,
      maxmem: 128 * 16_384 * 16 * 2,
    }, (error, key) => error ? reject(error) : resolve(key as Buffer))
  })
}

/** Guarda el PIN como `salt:clave`, igual que el patrón de Better Auth. */
export async function hashCashPin(pin: string) {
  const salt = randomBytes(16).toString('hex')
  const key = await scrypt(pin, salt)
  return `${salt}:${key.toString('hex')}`
}

export async function verifyCashPin(hash: string | null | undefined, pin: string) {
  if (!hash) return false
  const [salt, expected] = hash.split(':')
  if (!salt || !expected) return false
  const actual = await scrypt(pin, salt)
  const expectedBuffer = Buffer.from(expected, 'hex')
  return expectedBuffer.length === actual.length && timingSafeEqual(actual, expectedBuffer)
}

export function isValidCashPin(pin: unknown) {
  return typeof pin === 'string' && /^\d{4,8}$/.test(pin)
}
