-- Pulso Gym SaaS — PostgreSQL / Supabase multi-tenant schema
-- All tenant-owned records carry gym_id. Apply via a reviewed migration in production.
create extension if not exists pgcrypto;
create extension if not exists citext;

create type public.app_role as enum ('super_admin', 'gym_admin', 'staff', 'member');
create type public.member_status as enum ('active', 'expiring', 'expired', 'frozen', 'cancelled');
create type public.membership_status as enum ('active', 'expired', 'frozen', 'cancelled');
create type public.plan_type as enum ('monthly', 'quarterly', 'annual', 'class_pack', 'custom');
create type public.payment_status as enum ('pending', 'paid', 'failed', 'refunded', 'voided');
create type public.payment_method as enum ('cash', 'card', 'transfer', 'other');
create type public.booking_status as enum ('booked', 'attended', 'cancelled', 'no_show', 'waitlisted');
create type public.access_result as enum ('granted', 'denied_expired', 'denied_payment', 'denied_frozen', 'denied_unknown');

create or replace function public.set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;

create table public.gyms (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug citext not null unique,
  logo_url text,
  currency char(3) not null default 'USD',
  timezone text not null default 'America/Mexico_City',
  opening_hours jsonb not null default '{}'::jsonb,
  address text,
  phone text,
  email citext,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One user may belong to multiple gyms. A platform super-admin is represented by a
-- membership without gym_id, granted only by trusted provisioning (never client signup).
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  email citext not null,
  phone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.gym_memberships (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid references public.gyms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role public.app_role not null,
  member_id uuid,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (gym_id, user_id),
  check ((role = 'super_admin' and gym_id is null) or (role <> 'super_admin' and gym_id is not null))
);
create index gym_memberships_user_idx on public.gym_memberships(user_id, gym_id);

create or replace function public.is_gym_member(target_gym uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.gym_memberships gm
    where gm.gym_id = target_gym and gm.user_id = (select auth.uid()) and gm.is_active
  ) or exists (
    select 1 from public.gym_memberships gm
    where gm.gym_id is null and gm.user_id = (select auth.uid()) and gm.role = 'super_admin' and gm.is_active
  );
$$;
create or replace function public.has_gym_role(target_gym uuid, allowed public.app_role[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.gym_memberships gm
    where gm.gym_id = target_gym and gm.user_id = (select auth.uid()) and gm.is_active and gm.role = any(allowed)
  ) or exists (
    select 1 from public.gym_memberships gm
    where gm.gym_id is null and gm.user_id = (select auth.uid()) and gm.role = 'super_admin' and gm.is_active
  );
$$;

create table public.members (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete set null,
  first_name text not null,
  last_name text not null,
  email citext,
  phone text,
  national_id text,
  emergency_contact_name text,
  emergency_contact_phone text,
  goals text,
  medical_notes text,
  status public.member_status not null default 'active',
  qr_token uuid not null default gen_random_uuid(),
  joined_at date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (gym_id, id),
  unique (gym_id, national_id),
  unique (gym_id, qr_token)
);
create index members_gym_name_idx on public.members(gym_id, last_name, first_name);
create index members_gym_status_idx on public.members(gym_id, status);
create index members_gym_qr_idx on public.members(gym_id, qr_token);
alter table public.gym_memberships add constraint gym_memberships_member_fk foreign key (gym_id, member_id) references public.members(gym_id, id) on delete set null;

create table public.plans (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  name text not null,
  plan_type public.plan_type not null,
  price numeric(12,2) not null check (price >= 0),
  currency char(3) not null,
  duration_days integer check (duration_days > 0),
  class_credits integer check (class_credits > 0),
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (gym_id, id)
);
create table public.member_plans (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  member_id uuid not null,
  plan_id uuid not null,
  status public.membership_status not null default 'active',
  starts_on date not null,
  ends_on date not null,
  credits_remaining integer,
  auto_renew boolean not null default false,
  payment_provider text,
  provider_subscription_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (gym_id, member_id) references public.members(gym_id, id) on delete cascade,
  foreign key (gym_id, plan_id) references public.plans(gym_id, id),
  unique (gym_id, id),
  check (ends_on >= starts_on),
  check (credits_remaining is null or credits_remaining >= 0)
);
create index member_plans_expiring_idx on public.member_plans(gym_id, ends_on) where status = 'active';

create table public.classes (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  name text not null,
  description text,
  capacity integer not null check (capacity > 0),
  duration_minutes integer not null default 60 check (duration_minutes > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (gym_id, id)
);
create table public.class_sessions (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  class_id uuid not null,
  trainer_user_id uuid references public.profiles(id) on delete set null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  capacity integer not null check (capacity > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (gym_id, class_id) references public.classes(gym_id, id) on delete cascade,
  unique (gym_id, id),
  check (ends_at > starts_at)
);
create index class_sessions_schedule_idx on public.class_sessions(gym_id, starts_at);
create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  session_id uuid not null,
  member_id uuid not null,
  status public.booking_status not null default 'booked',
  booked_at timestamptz not null default now(),
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (gym_id, session_id) references public.class_sessions(gym_id, id) on delete cascade,
  foreign key (gym_id, member_id) references public.members(gym_id, id) on delete cascade,
  unique (gym_id, id),
  unique (gym_id, session_id, member_id)
);
create index bookings_member_idx on public.bookings(gym_id, member_id, booked_at desc);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  name text not null,
  sku text,
  price numeric(12,2) not null check (price >= 0),
  stock_quantity integer not null default 0 check (stock_quantity >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (gym_id, id),
  unique (gym_id, sku)
);
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  member_id uuid,
  member_plan_id uuid,
  recorded_by uuid references public.profiles(id) on delete set null,
  status public.payment_status not null default 'pending',
  method public.payment_method not null,
  amount numeric(12,2) not null check (amount >= 0),
  currency char(3) not null,
  description text,
  provider text,
  provider_payment_id text,
  idempotency_key text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (gym_id, member_id) references public.members(gym_id, id) on delete set null,
  foreign key (gym_id, member_plan_id) references public.member_plans(gym_id, id) on delete set null,
  unique (gym_id, id),
  unique (gym_id, idempotency_key)
);
create index payments_gym_date_idx on public.payments(gym_id, created_at desc);
create table public.payment_items (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  payment_id uuid not null,
  product_id uuid,
  description text not null,
  quantity integer not null default 1 check (quantity > 0),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  foreign key (gym_id, payment_id) references public.payments(gym_id, id) on delete cascade,
  foreign key (gym_id, product_id) references public.products(gym_id, id) on delete set null
);
create table public.cash_drawers (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  opened_by uuid not null references public.profiles(id),
  closed_by uuid references public.profiles(id),
  opening_amount numeric(12,2) not null default 0 check (opening_amount >= 0),
  closing_amount numeric(12,2) check (closing_amount >= 0),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  unique (gym_id, id),
  check ((closed_at is null) = (closing_amount is null))
);
create unique index one_open_drawer_per_gym on public.cash_drawers(gym_id) where closed_at is null;

create table public.check_ins (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  member_id uuid not null,
  recorded_by uuid references public.profiles(id) on delete set null,
  result public.access_result not null,
  checked_in_at timestamptz not null default now(),
  source text not null default 'reception' check (source in ('reception', 'qr', 'member_app')),
  foreign key (gym_id, member_id) references public.members(gym_id, id) on delete cascade
);
create index check_ins_gym_time_idx on public.check_ins(gym_id, checked_in_at desc);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  gym_id uuid references public.gyms(id) on delete cascade,
  actor_user_id uuid references public.profiles(id) on delete set null,
  action text not null,
  resource_type text not null,
  resource_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_gym_time_idx on public.audit_logs(gym_id, created_at desc);

-- Tenant-scoped row-level security. No tenant-owned table is accessible by gym_id guessing.
-- For member self-service, add explicit auth.uid/profile_id ownership checks on writes and reads.
do $$
declare t text;
begin
  foreach t in array array['gyms','gym_memberships','members','plans','member_plans','classes','class_sessions','bookings','products','payments','payment_items','cash_drawers','check_ins','audit_logs'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

create policy gyms_select on public.gyms for select using (public.is_gym_member(id));
create policy gyms_update on public.gyms for update using (public.has_gym_role(id, array['gym_admin']::public.app_role[])) with check (public.has_gym_role(id, array['gym_admin']::public.app_role[]));
create policy gym_memberships_select on public.gym_memberships for select using (public.is_gym_member(gym_id) or user_id = (select auth.uid()));
-- Membership role assignment is provisioned through a trusted server workflow, not self-service RLS updates.
-- This prevents an admin from changing their own role or granting super_admin through the client.

create policy members_tenant_select on public.members for select using (
  public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[])
  or profile_id = (select auth.uid())
);
create policy members_admin_write on public.members for all using (public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[])) with check (public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[]));
create policy plans_tenant_select on public.plans for select using (public.is_gym_member(gym_id));
create policy plans_admin_write on public.plans for all using (public.has_gym_role(gym_id, array['gym_admin']::public.app_role[])) with check (public.has_gym_role(gym_id, array['gym_admin']::public.app_role[]));
create policy member_plans_tenant_select on public.member_plans for select using (
  public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[])
  or exists (select 1 from public.members m where m.gym_id = member_plans.gym_id and m.id = member_plans.member_id and m.profile_id = (select auth.uid()))
);
create policy member_plans_staff_write on public.member_plans for all using (public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[])) with check (public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[]));
create policy classes_tenant_select on public.classes for select using (public.is_gym_member(gym_id));
create policy classes_admin_write on public.classes for all using (public.has_gym_role(gym_id, array['gym_admin']::public.app_role[])) with check (public.has_gym_role(gym_id, array['gym_admin']::public.app_role[]));
create policy class_sessions_tenant_select on public.class_sessions for select using (public.is_gym_member(gym_id));
create policy class_sessions_staff_write on public.class_sessions for all using (public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[])) with check (public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[]));
create policy bookings_tenant_select on public.bookings for select using (
  public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[])
  or exists (select 1 from public.members m where m.gym_id = bookings.gym_id and m.id = bookings.member_id and m.profile_id = (select auth.uid()))
);
create policy bookings_staff_write on public.bookings for all using (public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[])) with check (public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[]));
create policy products_tenant_select on public.products for select using (public.is_gym_member(gym_id));
create policy products_admin_write on public.products for all using (public.has_gym_role(gym_id, array['gym_admin']::public.app_role[])) with check (public.has_gym_role(gym_id, array['gym_admin']::public.app_role[]));
create policy payments_tenant_select on public.payments for select using (
  public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[])
  or exists (select 1 from public.members m where m.gym_id = payments.gym_id and m.id = payments.member_id and m.profile_id = (select auth.uid()))
);
create policy payments_staff_write on public.payments for all using (public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[])) with check (public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[]));
create policy payment_items_tenant_select on public.payment_items for select using (public.is_gym_member(gym_id));
create policy payment_items_staff_write on public.payment_items for all using (public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[])) with check (public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[]));
create policy cash_drawers_tenant_select on public.cash_drawers for select using (public.is_gym_member(gym_id));
create policy cash_drawers_staff_write on public.cash_drawers for all using (public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[])) with check (public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[]));
create policy check_ins_tenant_select on public.check_ins for select using (public.is_gym_member(gym_id));
create policy check_ins_staff_write on public.check_ins for all using (public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[])) with check (public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[]));
create policy audit_logs_admin_select on public.audit_logs for select using (public.has_gym_role(gym_id, array['gym_admin']::public.app_role[]));
create policy audit_logs_admin_insert on public.audit_logs for insert with check (public.has_gym_role(gym_id, array['gym_admin','staff']::public.app_role[]));

-- Supabase auth users may read/update their own profile only. Provisioning profile inserts
-- from auth.users should be performed by a trusted trigger or service-role workflow.
alter table public.profiles enable row level security;
create policy profiles_self_select on public.profiles for select using (id = (select auth.uid()));
create policy profiles_self_update on public.profiles for update using (id = (select auth.uid())) with check (id = (select auth.uid()));

create trigger gyms_updated_at before update on public.gyms for each row execute function public.set_updated_at();
create trigger profiles_updated_at before update on public.profiles for each row execute function public.set_updated_at();
create trigger members_updated_at before update on public.members for each row execute function public.set_updated_at();
create trigger plans_updated_at before update on public.plans for each row execute function public.set_updated_at();
create trigger member_plans_updated_at before update on public.member_plans for each row execute function public.set_updated_at();
create trigger classes_updated_at before update on public.classes for each row execute function public.set_updated_at();
create trigger class_sessions_updated_at before update on public.class_sessions for each row execute function public.set_updated_at();
create trigger products_updated_at before update on public.products for each row execute function public.set_updated_at();
