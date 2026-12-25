import { betterAuth } from 'better-auth'
import { pool } from '@/lib/db'

const isProduction = process.env.NODE_ENV === 'production' || process.env.PULSO_ENV === 'production'
const requireEmailVerification = process.env.REQUIRE_EMAIL_VERIFICATION === 'true'

export const auth = betterAuth({
  database: pool,
  // Almacenamiento persistente: en serverless la memoria se reinicia por
  // instancia y permitiría sortear el límite de inicio de sesión.
  // `window: 600` alinea la poda automática de filas expiradas con la ventana
  // de 10 minutos usada por las acciones sensibles del panel.
  rateLimit: { enabled: true, storage: 'database', window: 600 },
  baseURL:
    process.env.BETTER_AUTH_URL ??
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : process.env.V0_RUNTIME_URL ??
          (!isProduction && process.env.NODE_ENV === 'development'
            ? 'https://desarrollo-saas-gestion-gimnasios-3787a20a998103a8.v0.build'
            : undefined)),
  emailAndPassword: {
    enabled: true,
    // Desactivada en desarrollo; se activa en producción con REQUIRE_EMAIL_VERIFICATION=true.
    autoSignIn: !requireEmailVerification,
    requireEmailVerification,
  },
  trustedOrigins: [
    ...(!isProduction && process.env.NODE_ENV === 'development'
      ? [
          'http://localhost:3000',
          ...(process.env.V0_RUNTIME_URL
            ? [process.env.V0_RUNTIME_URL]
            : ['https://desarrollo-saas-gestion-gimnasios-3787a20a998103a8.v0.build']),
          ...(process.env.V0_DEV_APP_URL ? [process.env.V0_DEV_APP_URL] : []),
          ...(process.env.V0_BUILD_URL ? [process.env.V0_BUILD_URL] : []),
          ...(process.env.V0_SANDBOX_URL ? [process.env.V0_SANDBOX_URL] : []),
        ]
      : []),
    ...(process.env.NODE_ENV === 'production' || isProduction
      ? [
          ...(process.env.VERCEL_URL ? [`https://${process.env.VERCEL_URL}`] : []),
          ...(process.env.VERCEL_PROJECT_PRODUCTION_URL
            ? [`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`]
            : []),
        ]
      : []),
    ...(process.env.BETTER_AUTH_URL ? [process.env.BETTER_AUTH_URL] : []),
  ],
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
  },
  ...(!isProduction && process.env.NODE_ENV === 'development'
    ? {
        advanced: {
          defaultCookieAttributes: {
            sameSite: 'none' as const,
            secure: true,
          },
        },
      }
    : {}),
})
