# Pulso gym management SaaS

```text
app/
  layout.tsx                 # Global shell metadata and Spanish locale
  page.tsx                   # Redirects to /resumen
  (app)/
    layout.tsx               # Shared dashboard shell with navigation and notifications
    resumen/page.tsx         # Lightweight gym overview
    socios/page.tsx          # Member directory
    clases/page.tsx          # Class schedule and reservations
    planes/page.tsx          # Membership plans, renewals, pauses and cancellations
    finanzas/page.tsx        # Payments, partial collections, corrections and voiding
    inventario/page.tsx      # Product catalog, point of sale, stock and retail reports
    comunicaciones/page.tsx  # WhatsApp segments and campaigns
    check-in/page.tsx        # Reception and QR access
    equipo/page.tsx          # Staff accounts and permissions
    configuracion/page.tsx   # Gym profile and operating details
    suscripcion/page.tsx     # SaaS plan, usage, checkout and invoices
  api/
    billing/export/route.ts          # CSV export for members, payments and invoices
    billing/invoices/[id]/receipt/route.ts # Downloadable payment receipt
    finance/cash/[id]/receipt/route.ts # Printable daily cash reconciliation (shift-aware)
    cron/billing/route.ts            # Daily renewal and grace sweep
    cron/classes/route.ts            # Class waitlist expiry sweep (protected by CRON_SECRET)
    webhooks/culqi/route.ts          # Culqi charge and recurring-subscription webhook
    webhooks/mercadopago/route.ts    # Signed, idempotent payment webhook
  globals.css                # Semantic tokens, global styles, dashboard design system
components/
  dashboard-shell.tsx        # Sidebar, topbar, palette, notifications and billing alert
  dashboard-summary.tsx      # Resumen module
  billing-center.tsx         # SaaS subscription, Culqi checkout, auto-renew and invoice management
  inventory-management.tsx   # Point of sale, catalog/stock, sales history and retail reports
  pagination.tsx             # Shared PageSizeSelect/TableSort/Pagination controls
  use-paged-table.ts         # Client hook for server-paginated tables (page/size/sort/search)
lib/
  billing.ts                 # Plan catalog, trial/grace rules and pure billing helpers
  billing-server.ts          # Subscription lifecycle, limits and webhook reconciliation
  membership-cycle.ts        # Pure renewal, pause and cancellation date rules
  payment-cycle.ts           # Pure balance, partial allocation and overdue rules
  cash-cycle.ts              # Pure cash reconciliation and receivable aging rules
  cash-pin.ts                # Hash/verify cash PIN used to correct closed cash sessions
  class-credits.ts           # Class credit consumption/refund helpers
  classes-server.ts          # Server-side class helpers (waitlist expiry, etc.)
  pagination.ts              # Server-side table query normalization/sort/slice helpers
  retail-cycle.ts            # Pure product quantities, sale totals, stock and margin rules
  payments-server.ts         # Lazy and cron sweep that moves pending payments to overdue
  whatsapp.ts                # wa.me link/message helpers for manual WhatsApp notices
  payments/culqi.ts          # Card/Yape adapter, charge and recurring subscriptions, webhook auth
  payments/mercadopago.ts    # Checkout Pro fallback, signature verification and status mapping
scripts/
  migrate-*.mjs              # Additive, idempotent database migrations run by npm run db:migrate
  assert-demo-target.mjs     # Seed guard: blocks production, unknown DB hosts and protected gyms
  seed-demo.mjs              # Fictional demo data for the My GymPro test gym (npm run seed:demo)
  seed-notifications.mjs     # Notification-focused demo data scoped by gym slug
.github/
  workflows/ci.yml           # Tests, types and build; optional manual QA data reset
supabase/
  schema.sql                 # PostgreSQL schema, tenant relationships, indexes, and RLS policies
```

## Domain model

Pulso uses Neon Postgres with Better Auth for secure account sessions. Every dashboard module reads and writes tenant-scoped records in Neon: members, memberships, payments, classes, check-ins, communications, team access and SaaS billing. `supabase/schema.sql` is a legacy reference and is not the active schema.

- **Organization and access:** `gyms`, `profiles`, `gym_memberships`
- **Membership lifecycle:** `members`, `plans`, `member_plans`
- **Operations:** `check_ins`, `classes`, `class_sessions`, `bookings`
- **Revenue and retail:** `payments`, `payment_allocations`, `cash_sessions`, `cash_expenses`, `products`, `product_sales`, `product_sale_items`
- **SaaS billing:** `saas_subscriptions`, `saas_invoices`, `saas_payment_events`
- **Security and traceability:** tenant-scoped RLS policies, `audit_logs`, `set_updated_at()`

The SaaS cycle runs on a 14-day trial, a 30-day paid period and a 5-day grace window. A daily calendar marks expired trials and periods as `past_due`, issues one pending invoice and shows a warning in the dashboard. After grace, new members and team seats are blocked while reads and CSV exports stay available. Online payments use Culqi Checkout (card and Yape) as the primary gateway: the browser tokenizes the payment, the server creates the charge with the invoice in `metadata`, and the webhook re-fetches the charge from the provider before matching amount/currency/invoice. Mercado Pago Checkout Pro remains as a fallback when Culqi is not configured. Every provider event is stored in `saas_payment_events` for idempotency. Manual confirmation remains as an administrative fallback.

After the first invoice is paid, the gym admin can enable Culqi automatic renewals from `/suscripcion`. The browser tokenizes a card only (Yape cannot be stored), the server creates a Culqi customer, saves the card with validation disabled, reuses or creates a monthly plan by `short_name`, and starts the recurring subscription without an initial charge. `saas_subscriptions` only stores the provider IDs, card brand/last 4, next charge date and status; card data stays in Culqi. `subscription.charge.*` webhooks re-fetch the charge and reconcile it against the pending invoice, creating that invoice when the billing sweep has not run yet. `subscription.cancel.*` lifecycle events update the local state. Cancelling the SaaS plan or switching plans first cancels the Culqi subscription so no future charge uses the previous amount.

### Membership lifecycle

Memberships can be `active`, `paused` or `cancelled`. Renewing or assigning a plan when the member still has days left starts the new period the day after the current expiry, so paying early never loses days. Pausing stores `paused_on`/`paused_until`; reactivating adds the paused calendar days back to `ends_on`. Cancelling keeps the row and its reason for audit instead of deleting history. Plans can be edited without changing already-assigned memberships, and each change is written to `gym_audit_logs`. The additive `npm run db:migrate` sweep includes `scripts/migrate-memberships.mjs`.

### Payment collection

Payments keep `amount`, `amountPaid` and a derived balance. A pending or overdue charge accepts partial allocations in `payment_allocations`; the payment stays open until the balance reaches zero, and only then activates its membership. Fully paid charges can be voided with a reason instead of being deleted: `voided_at`/`void_reason` preserve the audit trail, and any membership created by that charge is cancelled so the member loses access. Pending charges can be corrected in concept, amount, method and due date, but not after they have allocations or an active membership. Pending charges whose due date passed are moved to `overdue` lazily when `/finanzas` loads and daily by `/api/cron/billing`. Dashboard totals and CSV exports use the remaining balance, and `npm run db:migrate` includes `scripts/migrate-payments.mjs`.

### Cash close and collection reports

`/finanzas` has three views: movements, daily cash and reports. Cash supports multiple shifts per business date (`shiftNumber`) with intermediate checks (`cash_checks`) and a printable receipt at `/api/finance/cash/[id]/receipt`. A closed session can be corrected only by an authorized admin who enters the configured cash PIN; corrections update the counted amount/notes and audit the change but never recalculate the expected amount. Cash expenses reduce the expected drawer amount. The drawer includes cash product sales, and the receipt separates membership income from retail income. Reports read `payment_allocations` plus non-voided `product_sales` as the source of truth for money received, so partial payments count as income when collected. The reports view compares collected vs invoiced, groups income by method and concept (plans plus “Productos y servicios”), and buckets outstanding balances by due date (current, 1–7, 8–30 and 31+ days). Server-paginated tables are used across finance, members, memberships, inventory, team, check-in and communications (default 10 rows; 10/15/20 selector; sortable columns). `npm run db:migrate` includes `scripts/migrate-cash.mjs`, `scripts/migrate-cash-shifts.mjs`, `scripts/migrate-payments.mjs` and `scripts/migrate-class-credits.mjs`.

### Class credits and waitlist

Class bookings consume a class credit when a waitlisted member is promoted/confirmed (or when the booking is created as confirmed). If the promoted member has no credits, the booking stays pending and the UI offers a manual WhatsApp link (`wa.me`) with a prefilled message. `GET/POST /api/cron/classes` (protected by `CRON_SECRET`) expires stale waitlist entries one hour before class start.

### Retail inventory and point of sale

`/inventario` has three views: point of sale, inventory and sales reports. Products are never deleted: archiving sets `isActive = false` and keeps their history. A sale stores the price and cost captured at that moment in `product_sale_items`, recalculates totals on the server and discounts stock inside the same transaction; voiding a sale restores the remaining products’ stock and removes it from cash and reports. Cash sales increase the expected drawer amount, and every active sale counts as collected and invoiced income. The view includes low-stock alerts, catalog and sales CSV exports, and per-product/method/daily breakdowns. `npm run db:migrate` includes `scripts/migrate-products.mjs`.

### Demo data

`npm run seed:demo` fills the `My GymPro` test gym (`my-gympro-75e482`) with plans, members, memberships, payments and allocations, cash sessions and expenses, products, sales and line items, classes, reservations and check-ins. It never touches other gyms: every row uses a reserved id prefix (`d0000000-…` through `dc000000-…`) and the target gym is resolved by slug, which can be overridden with `--gym=other-slug` or `DEMO_GYM_SLUG`. The script is idempotent and runs `--clean` first, so it can be re-run safely; `npm run seed:demo -- --clean` removes only those prefixed rows. Data is generated relative to the current Lima date, so the dashboard, cash drawer and reports always show recent activity. `npm run seed:notifications` is scoped the same way and no longer defaults to the first gym in the database.

The demo seed depends on the additive migrations accepting the current domain states: `member_memberships` allows `active`, `paused`, `cancelled`, `frozen` and `expired`, `payments` allows `voided`, and `class_reservations` uses the `member_id` column that Drizzle maps to the `memberId` property. The check-in screen resolves access with the gym's own timezone and distinguishes frozen, cancelled and inactive memberships from genuinely expired ones.

### Ambientes de prueba

Ver `TEST_ENVIRONMENT.md`. El repositorio prevé tres ambientes (`dev`, `qa` y `producción`) con bases de datos separadas y variables propias. `npm run guard:demo` y la guardia interna de los seeds impiden sembrar datos ficticios en producción o sobre gimnasios reales. `npm run db:reset:test` migra y reinicia los datos demo, y `npm run test:all` ejecuta pruebas, chequeo de tipos y build. `.github/workflows/ci.yml` ejecuta la verificación en cada PR y permite reiniciar QA de forma manual.

### Billing configuration

Copy `.env.example` to `.env.local`. Online checkout needs `CULQI_PUBLIC_KEY` and `CULQI_SECRET_KEY`; the webhook at `/api/webhooks/culqi` can optionally use `CULQI_WEBHOOK_USER` and `CULQI_WEBHOOK_PASSWORD` for Basic Auth and must be subscribed to `charge.*` and `subscription.*` events. Culqi automatic renewals also require the Subscriptions programme enabled on the Culqi account. Mercado Pago remains as fallback with `MERCADOPAGO_ACCESS_TOKEN` and `MERCADOPAGO_WEBHOOK_SECRET`. Retornos and webhooks use `APP_URL` (or `BETTER_AUTH_URL` locally). `CRON_SECRET` protects `/api/cron/billing`, which should run daily to issue pending invoices. `PLATFORM_ADMIN_EMAILS` limits manual confirmations once the gateway is enabled, and `BILLING_ALLOW_MANUAL_CONFIRMATION=true` keeps the pilot mode only for non-production environments.

## Tenant and access rules

Each gym-owned record includes `gym_id`. Composite foreign keys prevent connecting a member, plan, class session, booking, or payment to a record from another gym. `gym_memberships` assigns gym-admin, staff, and member roles; platform super-admin memberships are reserved for trusted provisioning. RLS uses the authenticated user's active gym membership, restricts member-facing records to the member's own profile, and limits finance and member administration to gym admins and staff.

`supabase/schema.sql` remains a reference schema for the wider gym domain and has not been applied to Neon. Authentication and payment records are persisted in Neon; the other gym modules still use prototype records and are not production data. Provision gym memberships and role changes through a trusted server-side workflow, and never accept tenant IDs, roles, prices, or check-in authorization from a client without server-side verification.
