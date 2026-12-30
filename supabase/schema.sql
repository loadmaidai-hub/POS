-- ==========================================================
-- POS + back-office schema for Supabase (PostgreSQL)
-- Run in: Supabase Dashboard > SQL Editor (in order, once)
--
-- Roles (highest to lowest):
--   admin  : everything, including other admins and audit log
--   owner  : shop owner — menu, events, staff (not admins), reports
--   staff  : sell and take payment, close day
--
-- Login: username + password through Supabase Auth.
--   Username is stored in `profiles`. Auth uses a synthetic email
--   "<username>@shop.local" so password login works without a real
--   email. Real email can be added later for email password reset.
-- ==========================================================

create extension if not exists "pgcrypto";

-- ---------- 1. profiles (one row per staff member) ----------
create table if not exists public.profiles (
  id                  uuid primary key references auth.users(id) on delete cascade,
  username            text not null unique check (username ~ '^[a-z0-9_.]{3,30}$'),
  display_name        text not null,
  email               text,                       -- optional real email for reset later
  role                text not null check (role in ('admin','owner','staff')),
  active              boolean not null default true,
  must_change_password boolean not null default true,
  created_at          timestamptz not null default now()
);

-- helper: current user's role (security definer avoids RLS recursion)
create or replace function public.current_role_name()
returns text language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and active
$$;

create or replace function public.is_manager()          -- owner or admin
returns boolean language sql stable as $$
  select public.current_role_name() in ('owner','admin')
$$;

create or replace function public.is_admin()
returns boolean language sql stable as $$
  select public.current_role_name() = 'admin'
$$;

-- ---------- 2. shop settings (single row) ----------
create table if not exists public.shop_settings (
  id                 int primary key default 1 check (id = 1),
  shop_name          text not null default 'ร้านของเรา',
  promptpay_target   text not null default '',   -- phone / national ID / e-Wallet
  merchant_name      text not null default '',
  merchant_city      text not null default '',
  updated_at         timestamptz not null default now()
);
insert into public.shop_settings (id) values (1) on conflict do nothing;

-- ---------- 3. menu ----------
create table if not exists public.menu_categories (
  id          text primary key,                  -- e.g. 'coffee'
  label       text not null,
  sort_order  int not null default 0
);

create table if not exists public.menu_items (
  id           uuid primary key default gen_random_uuid(),
  category_id  text not null references public.menu_categories(id),
  name         text not null,
  price        numeric(10,2) not null check (price >= 0),
  emoji        text,
  badge        text,
  options      jsonb not null default '[]'::jsonb,  -- e.g. ["เย็น","ร้อน"]
  active       boolean not null default true,
  sort_order   int not null default 0,
  updated_at   timestamptz not null default now()
);

-- ---------- 4. events (booths) ----------
create table if not exists public.events (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  place       text,
  event_date  date not null,
  status      text not null default 'open' check (status in ('open','closed')),
  created_by  uuid references public.profiles(id),
  created_at  timestamptz not null default now()
);

-- ---------- 5. orders (pay-first) ----------
create table if not exists public.orders (
  id           uuid primary key default gen_random_uuid(),
  channel      text not null check (channel in ('store','event')),
  event_id     uuid references public.events(id),
  business_date date not null default current_date,
  queue_no     int not null,
  status       text not null default 'unpaid'
                 check (status in ('unpaid','paid','making','ready','served','void')),
  total        numeric(10,2) not null check (total >= 0),
  pay_method   text check (pay_method in ('cash','promptpay')),
  created_by   uuid references public.profiles(id),
  paid_by      uuid references public.profiles(id),
  paid_at      timestamptz,
  void_reason  text,
  version      int not null default 1,            -- optimistic locking
  created_at   timestamptz not null default now(),
  -- event orders must have an event; store orders must not
  constraint channel_event_match check (
    (channel = 'event' and event_id is not null) or
    (channel = 'store' and event_id is null)
  ),
  -- queue numbers are unique per channel/event per business day
  unique (channel, event_id, business_date, queue_no)
);

create table if not exists public.order_lines (
  id            uuid primary key default gen_random_uuid(),
  order_id      uuid not null references public.orders(id) on delete cascade,
  menu_item_id  uuid references public.menu_items(id),
  name          text not null,                   -- snapshot at time of sale
  option        text,
  unit_price    numeric(10,2) not null,          -- snapshot at time of sale
  qty           int not null check (qty > 0)
);

-- ---------- 6. audit log ----------
create table if not exists public.audit_log (
  id          bigint generated always as identity primary key,
  actor_id    uuid references public.profiles(id),
  actor_name  text,
  action      text not null,
  detail      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

create or replace function public.log_action(p_action text, p_detail jsonb default '{}')
returns void language sql security definer set search_path = public as $$
  insert into public.audit_log (actor_id, actor_name, action, detail)
  select p.id, p.display_name, p_action, p_detail
  from public.profiles p where p.id = auth.uid()
$$;

-- ---------- 7. queue numbering (safe under concurrent devices) ----------
create or replace function public.next_queue(p_channel text, p_event uuid)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  -- serialise per channel/event so two devices never get the same number
  perform pg_advisory_xact_lock(hashtext(coalesce(p_channel,'') || coalesce(p_event::text,'')));
  select coalesce(max(queue_no), 0) + 1 into n
  from public.orders
  where channel = p_channel
    and event_id is not distinct from p_event
    and business_date = current_date;
  return n;
end $$;

-- ---------- 8. row level security ----------
alter table public.profiles        enable row level security;
alter table public.shop_settings   enable row level security;
alter table public.menu_categories enable row level security;
alter table public.menu_items      enable row level security;
alter table public.events          enable row level security;
alter table public.orders          enable row level security;
alter table public.order_lines     enable row level security;
alter table public.audit_log       enable row level security;

-- profiles: everyone signed in sees their own row; managers see all
create policy profiles_read on public.profiles for select
  using (id = auth.uid() or public.is_manager());
-- management of staff is done through the edge function (service role),
-- so there are no direct insert/update/delete policies for profiles.

-- settings: staff can read (needed for receipts/QR); managers update
create policy settings_read on public.shop_settings for select
  using (public.current_role_name() is not null);
create policy settings_write on public.shop_settings for update
  using (public.is_manager()) with check (public.is_manager());

-- menu: all signed-in staff read; managers write
create policy cat_read on public.menu_categories for select using (public.current_role_name() is not null);
create policy cat_write on public.menu_categories for all using (public.is_manager()) with check (public.is_manager());
create policy item_read on public.menu_items for select using (public.current_role_name() is not null);
create policy item_write on public.menu_items for all using (public.is_manager()) with check (public.is_manager());

-- events: staff read; managers create/close
create policy events_read on public.events for select using (public.current_role_name() is not null);
create policy events_write on public.events for all using (public.is_manager()) with check (public.is_manager());

-- orders: staff can sell and take payment; cannot delete; cannot void (manager only)
create policy orders_read on public.orders for select using (public.current_role_name() is not null);
create policy orders_insert on public.orders for insert
  with check (public.current_role_name() is not null and created_by = auth.uid());
create policy orders_update_staff on public.orders for update
  using (public.current_role_name() is not null)
  with check (public.current_role_name() is not null and status <> 'void');
create policy orders_void_manager on public.orders for update
  using (public.is_manager()) with check (public.is_manager());

create policy lines_read on public.order_lines for select using (public.current_role_name() is not null);
create policy lines_insert on public.order_lines for insert
  with check (public.current_role_name() is not null);

-- audit: only admin reads; nobody writes directly (use log_action)
create policy audit_read on public.audit_log for select using (public.is_admin());

-- ---------- 9. realtime (for multi-device sync and the queue screen) ----------
alter publication supabase_realtime add table public.orders;
alter publication supabase_realtime add table public.order_lines;
alter publication supabase_realtime add table public.events;

-- ---------- 10. seed categories (edit freely) ----------
insert into public.menu_categories (id, label, sort_order) values
  ('coffee','กาแฟ',1), ('tea','ชา & เครื่องดื่ม',2),
  ('dessert','ของหวาน',3), ('pizza','พิซซ่า',4)
on conflict do nothing;
