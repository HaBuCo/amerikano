-- Amerikano Evening: every day 21:30–23:30 Istanbul time, Turkish players
-- gather at the Amerikano quick tables. Players pledge to come ("Bu akşam
-- varım"); the app reminds them locally at 21:25. The window itself lives in
-- src/game/evening.ts, shared by the app and the Edge Functions; the waiting
-- table push below repeats it because it runs in SQL.

create table public.evening_rsvps (
  event_date date not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  -- Set when the player matchmakes into an Amerikano quick table during that evening.
  showed_up_at timestamptz,
  primary key (event_date, user_id)
);

create index evening_rsvps_user_idx on public.evening_rsvps (user_id);

alter table public.evening_rsvps enable row level security;
alter table public.evening_rsvps force row level security;
revoke all on public.evening_rsvps from public, anon, authenticated;
grant all on public.evening_rsvps to service_role;

-- One query for the pledge count and the viewer's own pledge; it rides on
-- requests the app already makes (lobby activity, friends list).
create or replace function public.evening_status(p_user_id uuid, p_date date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'going', count(*),
    'youGoing', coalesce(bool_or(rsvp.user_id = p_user_id), false))
  from public.evening_rsvps rsvp where rsvp.event_date = p_date;
$$;

revoke all on function public.evening_status(uuid, date) from public, anon, authenticated;
grant execute on function public.evening_status(uuid, date) to service_role;

-- Match results did not say which game was played; rooms are deleted later,
-- so the ruleset is copied onto each result row as it is written.
alter table public.player_match_results add column if not exists ruleset text;

create or replace function private.stamp_match_result_ruleset()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.ruleset is null then
    select room.ruleset into new.ruleset from public.rooms room where room.id = new.room_id;
  end if;
  return new;
end;
$$;

drop trigger if exists stamp_match_result_ruleset on public.player_match_results;
create trigger stamp_match_result_ruleset
before insert on public.player_match_results
for each row execute function private.stamp_match_result_ruleset();

-- "A table is waiting" pushes never brought anyone back (0 of 56 recipients
-- played within 90 minutes): outside a common hour nobody is around to answer.
-- They now go out only during the evening, only for Amerikano tables and only
-- to Turkish players, still at most once per player every 12 hours.
create or replace function public.claim_waiting_table_push(p_room_id uuid, p_limit integer default 30)
returns table(user_id uuid, token text, language text, entry_fee integer, waiting_players bigint)
language plpgsql security definer set search_path = '' as $$
declare
  claimed public.rooms%rowtype;
  humans bigint;
  istanbul_time time := (now() at time zone 'Europe/Istanbul')::time;
begin
  if istanbul_time < time '21:30' or istanbul_time >= time '23:30' then return; end if;

  update public.rooms set waiting_push_sent_at = now()
    where id = p_room_id and visibility = 'public' and status = 'waiting'
      and ruleset not in ('rummy-v1', 'contract-v1')
      and expires_at > now() and waiting_push_sent_at is null
      -- Most quick tables fill within seconds; only announce ones that keep waiting.
      and created_at <= now() - interval '20 seconds'
    returning * into claimed;
  if claimed.id is null then return; end if;

  select count(*) into humans from public.room_members member
    where member.room_id = claimed.id and member.last_seen_at >= now() - interval '45 seconds';
  if humans = 0 or humans >= 4 then return; end if;

  return query
  with targets as (
    select profile.user_id from public.profiles profile
    join public.coin_wallets wallet on wallet.user_id = profile.user_id
    where profile.last_active_at between now() - interval '14 days' and now() - interval '10 minutes'
      and (profile.last_table_push_at is null or profile.last_table_push_at < now() - interval '12 hours')
      and wallet.balance >= claimed.entry_fee
      and exists (select 1 from public.push_tokens push where push.user_id = profile.user_id and push.language = 'tr')
      and not exists (select 1 from public.room_members member
        where member.room_id = claimed.id and member.user_id = profile.user_id)
    order by profile.last_active_at desc
    limit greatest(1, least(p_limit, 100))
  ), stamped as (
    update public.profiles profile set last_table_push_at = now()
    from targets where profile.user_id = targets.user_id
    returning profile.user_id
  )
  select push.user_id, push.token, push.language, claimed.entry_fee, humans
  from public.push_tokens push join stamped on stamped.user_id = push.user_id
  where push.language = 'tr';
end;
$$;

revoke all on function public.claim_waiting_table_push(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_waiting_table_push(uuid, integer) to service_role;
