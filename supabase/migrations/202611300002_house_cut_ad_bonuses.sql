-- Monetization: paid tables keep a 10% house cut, and three free coin moments
-- can be doubled by watching a rewarded video (daily gift, rescue, paid win).
--
-- Before this, paid matches were zero-sum among the humans at the table, so the
-- coin supply only grew through daily gifts and nobody ever needed to buy.

alter table public.coin_ledger drop constraint coin_ledger_kind_check;
alter table public.coin_ledger add constraint coin_ledger_kind_check
  check (kind in ('opening', 'daily', 'entry', 'prize', 'refund', 'purchase', 'rewarded', 'cosmetic', 'rescue', 'ad-bonus'));

-- Read by the app with the rest of the wallet row, so the "watch a video"
-- offers need no extra request.
alter table public.coin_wallets
  add column if not exists daily_bonus_on date,
  add column if not exists rescue_bonus_on date;

-- One row per granted video bonus: makes each grant idempotent and lets the
-- win bonus be limited per day. Server only.
create table public.ad_bonus_claims (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('daily', 'rescue', 'win')),
  ref text not null check (char_length(ref) between 1 and 80),
  amount bigint not null check (amount > 0),
  claimed_on date not null default (now() at time zone 'utc')::date,
  created_at timestamptz not null default now(),
  primary key (user_id, kind, ref)
);
create index ad_bonus_claims_daily_idx on public.ad_bonus_claims (user_id, kind, claimed_on);
alter table public.ad_bonus_claims enable row level security;
alter table public.ad_bonus_claims force row level security;
revoke all on public.ad_bonus_claims from public, anon, authenticated;
grant all on public.ad_bonus_claims to service_role;

-- Same settlement as 202610130003, except that the players share the pot minus
-- the house cut. Abandoned-match refunds still return the full entry fee.
create or replace function public.record_online_game_result(
  p_room_id uuid, p_winner_ids uuid[], p_scores jsonb
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  selected_room public.rooms%rowtype;
  participant record;
  participant_count integer;
  participant_place integer;
  human_ids uuid[];
  human_scores integer[];
  slot_awards bigint[];
  awards jsonb := '{}'::jsonb;
  human_count integer;
  first_award bigint;
  remaining bigint;
  weight_total bigint := 0;
  weight bigint;
  assigned bigint;
  leftover bigint;
  global_min integer;
  position integer;
  tie_end integer;
  tie_sum bigint;
  tie_size integer;
  share bigint;
  coin_entry record;
  -- Mirrors HOUSE_CUT_PERCENT in src/game/coin-economy.ts.
  house_cut_percent constant integer := 10;
  distributable bigint;
begin
  select * into selected_room from public.rooms where id = p_room_id for update;
  if selected_room.id is null or selected_room.status <> 'finished' or selected_room.result_recorded then return false; end if;
  select count(*) into participant_count from jsonb_each(p_scores);
  if participant_count not between 2 and 6 then raise exception 'invalid participant count'; end if;
  for participant in
    select member.user_id, (p_scores ->> member.user_id::text)::integer as score
      from public.room_members member
      where member.room_id = p_room_id and p_scores ? member.user_id::text
  loop
    select 1 + count(*) into participant_place from jsonb_each_text(p_scores) score_entry
      where score_entry.value::integer < participant.score;
    insert into public.player_match_results (room_id, user_id, score, place, player_count, won)
      values (p_room_id, participant.user_id, participant.score, participant_place,
        participant_count, participant.user_id = any(p_winner_ids));
  end loop;
  update public.profiles profile set games_played = profile.games_played + 1,
    wins = profile.wins + case when profile.user_id = any(p_winner_ids) then 1 else 0 end,
    updated_at = now()
    where exists (select 1 from public.room_members member
      where member.room_id = p_room_id and member.user_id = profile.user_id);

  if selected_room.coin_pot > 0 then
    select array_agg(entry.user_id order by (p_scores ->> entry.user_id::text)::integer, entry.user_id),
      array_agg((p_scores ->> entry.user_id::text)::integer order by (p_scores ->> entry.user_id::text)::integer, entry.user_id)
      into human_ids, human_scores
      from public.room_coin_entries entry
      join public.room_members member on member.room_id = entry.room_id and member.user_id = entry.user_id
      where entry.room_id = p_room_id and entry.match_no = selected_room.coin_match_no
        and p_scores ? entry.user_id::text;
    human_count := coalesce(array_length(human_ids, 1), 0);
    if human_count = 0 then
      -- If every human left, refund the entry fees instead of stranding coins.
      for coin_entry in select * from public.room_coin_entries
        where room_id = p_room_id and match_no = selected_room.coin_match_no order by user_id loop
        perform private.change_coins(coin_entry.user_id, coin_entry.entry_fee,
          'refund:' || p_room_id || ':' || selected_room.coin_match_no, 'refund', p_room_id);
      end loop;
    else
      select min(value::integer) into global_min from jsonb_each_text(p_scores);
      -- The table keeps its cut; players share the rest. Refunds above stay whole.
      distributable := selected_room.coin_pot - selected_room.coin_pot * house_cut_percent / 100;
      slot_awards := array_fill(0::bigint, array[human_count]);
      if human_count = 1 then
        slot_awards[1] := distributable;
      else
        first_award := case when human_scores[1] > global_min
          then distributable / 2
          else distributable * 3 / 4 end;
        slot_awards[1] := first_award;
        remaining := distributable - first_award;
        for position in 2..human_count loop
          weight := (human_count - position + 1) * (human_count - position + 2) / 2;
          weight_total := weight_total + weight;
        end loop;
        assigned := 0;
        for position in 2..human_count loop
          weight := (human_count - position + 1) * (human_count - position + 2) / 2;
          slot_awards[position] := remaining * weight / weight_total;
          assigned := assigned + slot_awards[position];
        end loop;
        leftover := remaining - assigned;
        for position in 2..human_count loop
          exit when leftover = 0;
          slot_awards[position] := slot_awards[position] + 1;
          leftover := leftover - 1;
        end loop;
      end if;
      position := 1;
      while position <= human_count loop
        tie_end := position;
        while tie_end < human_count and human_scores[tie_end + 1] = human_scores[position] loop
          tie_end := tie_end + 1;
        end loop;
        tie_sum := 0;
        for participant_place in position..tie_end loop
          tie_sum := tie_sum + slot_awards[participant_place];
        end loop;
        tie_size := tie_end - position + 1;
        for participant_place in position..tie_end loop
          share := tie_sum / tie_size + case when participant_place - position < tie_sum % tie_size then 1 else 0 end;
          awards := jsonb_set(awards, array[human_ids[participant_place]::text], to_jsonb(share), true);
        end loop;
        position := tie_end + 1;
      end loop;
      -- Wallet locks always follow UUID order, independent of score order.
      for coin_entry in select * from public.room_coin_entries
        where room_id = p_room_id and match_no = selected_room.coin_match_no order by user_id loop
        share := coalesce((awards ->> coin_entry.user_id::text)::bigint, 0);
        if share > 0 then
          perform private.change_coins(coin_entry.user_id, share,
            'prize:' || p_room_id || ':' || selected_room.coin_match_no, 'prize', p_room_id);
        end if;
        update public.room_coin_entries set payout = share
          where room_id = p_room_id and match_no = selected_room.coin_match_no and user_id = coin_entry.user_id;
      end loop;
    end if;
    update public.rooms set coin_pot = 0 where id = p_room_id;
  end if;
  update public.rooms set result_recorded = true where id = p_room_id;
  return true;
end;
$$;

-- Grants the video bonus for one moment. Returns {"balance", "bonus"}.
-- Raises 'ad bonus not eligible', 'ad bonus already claimed' or
-- 'ad bonus daily limit'; the Edge Function turns these into messages.
--   daily:  the amount of today's daily gift, once, after claiming it.
--   rescue: the amount of today's rescue, once, after claiming it.
--   win:    the net win of the player's most recent paid match, capped at
--           p_win_cap, within 30 minutes of settlement and at most
--           p_win_daily_limit times a day. Only the latest match counts, so a
--           later loss closes the offer for an earlier win.
create or replace function public.claim_ad_bonus(
  p_user_id uuid, p_kind text, p_win_cap bigint, p_win_daily_limit integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'utc')::date;
  wallet public.coin_wallets%rowtype;
  outcome public.coin_match_outcomes%rowtype;
  bonus bigint;
  claim_ref text;
  used integer;
  next_balance bigint;
begin
  -- Serializes every bonus for this player behind the wallet row.
  select * into wallet from public.coin_wallets where user_id = p_user_id for update;
  if wallet.user_id is null then raise exception 'wallet not found'; end if;

  if p_kind = 'daily' then
    if wallet.daily_claimed_on is distinct from today then raise exception 'ad bonus not eligible'; end if;
    if wallet.daily_bonus_on = today then raise exception 'ad bonus already claimed'; end if;
    select amount into bonus from public.coin_ledger
      where user_id = p_user_id and event_key = 'daily-' || today::text;
    claim_ref := today::text;
    update public.coin_wallets set daily_bonus_on = today where user_id = p_user_id;
  elsif p_kind = 'rescue' then
    if wallet.rescue_claimed_on is distinct from today then raise exception 'ad bonus not eligible'; end if;
    if wallet.rescue_bonus_on = today then raise exception 'ad bonus already claimed'; end if;
    select amount into bonus from public.coin_ledger
      where user_id = p_user_id and event_key = 'rescue-' || today::text;
    claim_ref := today::text;
    update public.coin_wallets set rescue_bonus_on = today where user_id = p_user_id;
  elsif p_kind = 'win' then
    select * into outcome from public.coin_match_outcomes
      where user_id = p_user_id
      order by settled_at desc limit 1;
    if outcome.user_id is null or outcome.net_coins <= 0
      or outcome.settled_at <= now() - interval '30 minutes' then
      raise exception 'ad bonus not eligible';
    end if;
    claim_ref := outcome.room_id::text || ':' || outcome.match_no::text;
    if exists (select 1 from public.ad_bonus_claims
      where user_id = p_user_id and kind = 'win' and ref = claim_ref) then
      raise exception 'ad bonus already claimed';
    end if;
    select count(*) into used from public.ad_bonus_claims
      where user_id = p_user_id and kind = 'win' and claimed_on = today;
    if used >= p_win_daily_limit then raise exception 'ad bonus daily limit'; end if;
    bonus := least(outcome.net_coins, p_win_cap);
  else
    raise exception 'ad bonus not eligible';
  end if;

  if bonus is null or bonus <= 0 then raise exception 'ad bonus not eligible'; end if;
  insert into public.ad_bonus_claims (user_id, kind, ref, amount, claimed_on)
    values (p_user_id, p_kind, claim_ref, bonus, today)
    on conflict do nothing;
  if not found then raise exception 'ad bonus already claimed'; end if;
  -- No room_id: the short-lived room row may already be gone.
  next_balance := private.change_coins(p_user_id, bonus, 'ad-' || p_kind || ':' || claim_ref, 'ad-bonus', null);
  return jsonb_build_object('balance', next_balance, 'bonus', bonus);
end;
$$;

revoke all on function public.claim_ad_bonus(uuid, text, bigint, integer) from public, anon, authenticated;
grant execute on function public.claim_ad_bonus(uuid, text, bigint, integer) to service_role;
