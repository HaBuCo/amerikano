-- Short Amerikano tables: 6 deals instead of 12 (ruleset 'amerikano-6-v1').
--
-- The entry fee is the same, but the stakes are halved: every player gets
-- halfway between their full-table award and their entry fee after the house
-- cut. Wins and losses are both about halved, and the table still keeps its
-- 10% cut. A player who left the match is settled the same way. Refunds of
-- matches every human abandoned stay whole.
--
-- The deals themselves are drawn by the room function (rulesForTable); the
-- database only needs to tell the two lengths apart, which it already does by
-- ruleset for matchmaking, lobby counts and match results.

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
  short_table boolean;
begin
  select * into selected_room from public.rooms where id = p_room_id for update;
  if selected_room.id is null or selected_room.status <> 'finished' or selected_room.result_recorded then return false; end if;
  -- Mirrors SHORT_RULESET_ID in src/game/engine.ts.
  short_table := selected_room.ruleset = 'amerikano-6-v1';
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
        if short_table then
          -- Half the deals, half the stakes: halfway between the full-table award and
          -- the entry fee after the house cut. Mirrors shortTablePayout().
          share := (share + coin_entry.entry_fee - coin_entry.entry_fee * house_cut_percent / 100) / 2;
        end if;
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


revoke all on function public.record_online_game_result(uuid, uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.record_online_game_result(uuid, uuid[], jsonb) to service_role;
