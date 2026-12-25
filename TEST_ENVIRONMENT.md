# Ambientes dev / QA / producción

Este documento describe la preparación del repositorio para tres ambientes. La configuración de Vercel y Neon se hará en una segunda fase; aquí sólo están los scripts, la guardia de seguridad, CI y la documentación.

## 1. Mapa de ambientes

| Ambiente | Rama Git | Despliegue previsto | Base de datos | Datos |
|---|---|---|---|---|
| Dev | `dev`, `feature/*` | Local (`npm run dev`) | branch Neon `dev` | Demo desechable |
| QA | `qa` | Proyecto Vercel propio, URL fija | branch Neon `qa` | Demo predecible, reiniciable |
| Producción | `main` | Proyecto Vercel de producción | branch Neon `production` | Datos reales, sin sembrar |

Promoción: `feature/*` → `dev` → `qa` → `main`. Nunca se siembra datos ficticios en producción.

## 2. Variables por ambiente

| Variable | Dev | QA | Producción |
|---|---|---|---|
| `DATABASE_URL` | branch `dev` | branch `qa` | branch `production` |
| `BETTER_AUTH_SECRET` | aleatorio local | aleatorio de QA | aleatorio propio |
| `BETTER_AUTH_URL` | `http://localhost:3000` | URL fija de QA | dominio real |
| `APP_URL` | igual que arriba | igual que arriba | igual que arriba |
| `CRON_SECRET` | local | de QA | de producción |
| `PULSO_ENV` | `dev` | `qa` | `production` |
| `PULSO_ALLOWED_DB_HOSTS` | opcional | host exacto del branch QA | no aplica |
| `DEMO_GYM_SLUG` | `my-gympro-75e482` | `my-gympro-75e482` | sin valor |
| `CULQI_*`, `MERCADOPAGO_*` | vacías | sólo credenciales de prueba | sólo credenciales reales |
| `PLATFORM_ADMIN_EMAILS` | correo de pruebas | correo de pruebas | correos reales de operación |
| `BILLING_ALLOW_MANUAL_CONFIRMATION` | `true` | `true` | sin definir |
| `PG_POOL_MAX`, `DATABASE_SSL` | `5`, `true` | `5`, `true` | según tamaño del plan, `true` |
| `REQUIRE_EMAIL_VERIFICATION` | `false` | `false` | `true` con proveedor de correo |

`PULSO_ENV` es la fuente de verdad de la guardia. En un proyecto de Vercel de QA, `VERCEL_ENV` también vale `production`, por eso hay que declarar `PULSO_ENV=qa` explícitamente.

En producción define siempre `PLATFORM_ADMIN_EMAILS`: sin pasarela configurada y sin lista, la confirmación manual queda abierta a cualquier correo.

## 3. Scripts nuevos

```json
{
  "test:all": "npm test && npx tsc --noEmit --incremental false && npm run build",
  "db:reset:test": "npm run db:migrate && npm run seed:demo && npm run seed:notifications",
  "guard:demo": "node scripts/assert-demo-target.mjs"
}
```

- `npm run test:all`: verificación completa antes de subir un PR.
- `npm run db:reset:test`: migra y reinicia los datos demo. Úsalo contra dev o QA, nunca contra producción.
- `npm run guard:demo`: valida el objetivo de siembra sin insertar datos.

Uso local típico:

```powershell
npm ci
npm run guard:demo
npm run db:reset:test
npm run test:all
```

## 4. Guardia de siembra

`scripts/assert-demo-target.mjs` se ejecuta automáticamente al inicio de `seed-demo.mjs` y `seed-notifications.mjs`, y también puede llamarse por separado. Rechaza la siembra cuando:

1. `PULSO_ENV` (o, en su defecto, `VERCEL_ENV` / `NODE_ENV`) resuelve a `production`.
2. Falta `DATABASE_URL` o no es una URL válida.
3. El host de la BD no está en `PULSO_ALLOWED_DB_HOSTS`, cuando esa lista está definida.
4. El gimnasio objetivo no existe por slug.
5. El gimnasio coincide con un gimnasio real protegido (id `91925e14-...` o correo `jose280726@gmail.com`, ampliables con `PULSO_PROTECTED_GYM_IDS` y `PULSO_PROTECTED_GYM_EMAILS`).

Si necesitas sembrar otro gimnasio de prueba, usa `npm run seed:demo -- --gym=mi-slug`: la guardia seguirá bloqueando los gimnasios protegidos.

## 5. CI

`.github/workflows/ci.yml` hace dos cosas:

- **verify** en `push` a `dev`, `qa`, `main` y en todo `pull_request`: `npm ci`, `npm test`, `npx tsc --noEmit --incremental false` y `npm run build`. Usa Node 22 y cachea `.next/cache` según la guía de Next.js.
- **reset-qa-data**, manual vía `workflow_dispatch` con la opción `reset_qa_data`: ejecuta `guard:demo` y `db:reset:test` usando el secret `DATABASE_URL_QA` y el GitHub Environment `qa`.

Antes de usar el job manual hay que crear el Environment `qa` en GitHub y el secret `DATABASE_URL_QA`. El job de verificación no necesita secretos.

## 6. Checklist de QA manual

Una vez configurados los ambientes:

- `/resumen`: métricas y alertas con datos demo recientes.
- `/socios`: búsqueda, orden y paginación 10/15/20.
- `/planes`: renovación con deuda pendiente bloqueada.
- `/finanzas`: cobros parciales, anulación sin reembolso, caja por turnos, arqueos y corrección con PIN.
- `/inventario`: venta, anulación y reposición de stock.
- `/clases`: lista de espera, créditos y aviso manual por `wa.me`.
- `/comunicaciones`: segmentos y envío manual.
- `/check-in`: acceso por QR/código.
- `/configuracion`: PIN de caja.
- `/suscripcion`: facturas y confirmación manual.
- Crons: `GET /api/cron/billing` y `GET /api/cron/classes` con `Authorization: Bearer <CRON_SECRET>` de QA. `vercel.json` programa billing a diario (`0 6 * * *`) y clases cada 15 minutos; Vercel envía automáticamente el header `Authorization` con `CRON_SECRET`.
- Rate limit: la tabla `rateLimit` (creada por `npm run db:migrate`) comparte el contador persistente de Better Auth con la activación del portal y el PIN de caja.

## 7. Datos pendientes para la fase de hosting

Para configurar Vercel y Neon más adelante necesito:

1. Dominio de producción y dominio deseado para QA (por ejemplo `tudominio.com` y `qa.tudominio.com`).
2. Nombre del proyecto de Vercel para QA y para producción (o confirmo si los creo con nombres propuestos).
3. ID del proyecto de Neon y nombres de los branches `qa` y `production` (o crearlos desde cero).
4. Región preferida en Neon; si no hay preferencia, se usará la más cercana a Perú disponible.
5. Correos reales de operación para `PLATFORM_ADMIN_EMAILS` en producción.
6. Confirmación de que los secretos se crearán en Vercel y en GitHub Secrets, sin subirlos al repositorio.
