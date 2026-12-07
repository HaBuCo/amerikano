-- Product analytics: the app queues a few events (sessions, lessons, single
-- and online games, notifications opened, store) and sends them along with
-- the friends list and lobby requests it makes anyway, so they cost no extra
-- Edge Function calls. The Edge Functions accept only the events listed in
-- src/analytics/events.ts. Rows are kept for 120 days and go with the account.

create table public.analytics_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  event text not null check (event ~ '^[a-z_]{3,40}$'),
  props jsonb not null default '{}'::jsonb check (jsonb_typeof(props) = 'object' and octet_length(props::text) <= 1000),
  -- When it happened on the phone (checked for plausibility by the function); received_at is when it arrived.
  client_at timestamptz not null,
  received_at timestamptz not null default now(),
  app_version text not null default '' check (char_length(app_version) <= 20),
  platform text not null default 'unknown' check (platform in ('ios', 'android', 'web', 'unknown'))
);

create index analytics_events_event_time_idx on public.analytics_events (event, client_at);
create index analytics_events_user_time_idx on public.analytics_events (user_id, client_at);
create index analytics_events_received_idx on public.analytics_events (received_at);

alter table public.analytics_events enable row level security;
alter table public.analytics_events force row level security;
revoke all on public.analytics_events from public, anon, authenticated;
grant all on public.analytics_events to service_role;

-- Nightly retention: 120 days.
create extension if not exists pg_cron;

select cron.schedule(
  'analytics-events-retention',
  '17 3 * * *',
  $$delete from public.analytics_events where received_at < now() - interval '120 days'$$
);
