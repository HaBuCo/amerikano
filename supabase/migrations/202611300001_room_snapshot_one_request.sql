-- One room view used to cost the room Edge Function five API requests: the
-- presence heartbeat RPC, then rooms, room_members, room_bots and profiles.
-- Every request is billed as a log line on the free plan, and players fetch the
-- view every few seconds. This function does the same work in one request.
--
-- Order: membership is checked before anything about the room is returned
-- (outsiders learn nothing), the heartbeat runs only on rooms that have not
-- expired, an expired room is cleaned up, then public waiting tables refresh
-- their quick-start timer and mark members ready. The final
-- read is a single SELECT, so the room revision, the private state and the
-- roster all come from one snapshot, as the embedded PostgREST read did.
create or replace function public.read_room_snapshot(
  p_room_id uuid,
  p_user_id uuid,
  p_touch boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  room_open boolean := false;
  waiting_public boolean;
  snapshot jsonb;
begin
  select room.expires_at > now(), room.visibility = 'public' and room.status = 'waiting'
  into room_open, waiting_public
  from public.rooms room
  where room.id = p_room_id;
  room_open := coalesce(room_open, false);

  if p_touch then
    -- The heartbeat extends a room's expiry, so it must not run on a room
    -- that has already expired: that would bring an abandoned table back.
    if room_open then
      if not public.touch_online_room_member(p_room_id, p_user_id) then
        return jsonb_build_object('member', false);
      end if;
    elsif not exists (
      select 1 from public.room_members where room_id = p_room_id and user_id = p_user_id
    ) then
      return jsonb_build_object('member', false);
    end if;
  end if;

  if not room_open then
    delete from public.rooms where id = p_room_id and expires_at < now();
    return jsonb_build_object('member', true, 'room', null);
  end if;

  if waiting_public then
    -- Playing tables do not need a lobby row lock on every move/fetch.
    perform public.refresh_quick_room_timer(p_room_id);
    update public.room_members set ready = true where room_id = p_room_id and ready = false;
  end if;

  select jsonb_build_object(
    'member', true,
    'room', (
      select to_jsonb(selected) from (
        select room.id, room.code, room.host_id, room.ruleset, room.revision, room.status,
          room.visibility, room.updated_at, room.quick_three_since, room.quick_four_since,
          room.entry_fee, room.coin_pot, room.coin_match_no, room.result_recorded,
          (select jsonb_build_object('state', state.state) from public.room_states state
            where state.room_id = room.id) as room_states
        from public.rooms room
        where room.id = p_room_id and room.expires_at > now()
      ) selected
    ),
    'members', coalesce((
      select jsonb_agg(to_jsonb(member) order by member.seat) from (
        select user_id, display_name, ready, seat, last_seen_at, joined_at
        from public.room_members where room_id = p_room_id
      ) member
    ), '[]'::jsonb),
    'bots', coalesce((
      select jsonb_agg(to_jsonb(bot) order by bot.created_at) from (
        select id, display_name, avatar_key, created_at
        from public.room_bots where room_id = p_room_id
      ) bot
    ), '[]'::jsonb),
    'profiles', coalesce((
      select jsonb_agg(to_jsonb(profile)) from (
        select profile.user_id, profile.username, profile.avatar_key, profile.experience,
          profile.games_played, profile.wins
        from public.profiles profile
        join public.room_members member on member.user_id = profile.user_id
        where member.room_id = p_room_id
      ) profile
    ), '[]'::jsonb)
  )
  into snapshot;

  return snapshot;
end;
$$;

revoke all on function public.read_room_snapshot(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.read_room_snapshot(uuid, uuid, boolean) to service_role;
