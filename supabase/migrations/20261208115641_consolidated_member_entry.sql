-- Auth ownership is resolved in a non-exposed helper, never from user_metadata.
create schema if not exists entry_private;
revoke all on schema entry_private from public, anon;
grant usage on schema entry_private to authenticated;

create or replace function entry_private.verified_discord_id()
returns text language plpgsql stable security definer set search_path = ''
as $$
declare uid uuid := auth.uid(); discord_id text; identities_count integer;
begin
  if uid is null or not exists (select 1 from auth.users where id = uid) then
    raise exception 'not-authenticated' using errcode = '42501';
  end if;
  select count(*), min(provider_id) into identities_count, discord_id
  from auth.identities where user_id = uid and provider = 'discord';
  if identities_count > 1 then
    raise exception 'ambiguous-discord-identity' using errcode = '42501';
  end if;
  return nullif(discord_id, '');
end;
$$;
revoke all on function entry_private.verified_discord_id() from public, anon;
grant execute on function entry_private.verified_discord_id() to authenticated;

-- No caller-selected IDs. All public reads retain the caller's existing RLS.
create or replace function public.load_member_entry()
returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
declare
  uid uuid := auth.uid(); verified_discord_id text;
  m public.members%rowtype; i public.identities%rowtype; d public.discord_members%rowtype;
  required_role text; context jsonb; discord_check jsonb := null; member jsonb := null;
  identity_count integer; request_status text; effective_access text; reason text;
begin
  verified_discord_id := entry_private.verified_discord_id();
  if verified_discord_id is not null then
    select required_discord_role_id into required_role from public.club_settings where id;
    if not found then raise exception 'missing-club-settings'; end if;
    select * into d from public.discord_members where discord_id = verified_discord_id;
    discord_check := jsonb_build_object('present', coalesce(d.present, false),
      'hasRequiredRole', coalesce(d.present, false) and exists (
        select 1 from jsonb_array_elements(d.roles) r where r->>'id' = required_role));
  end if;
  select * into m from public.members where auth_user_id = uid;
  if m.id is not null then
    select count(*) into identity_count from public.identities where member_id = m.id;
    if identity_count > 1 then raise exception 'ambiguous-member-identity'; end if;
    select * into i from public.identities where member_id = m.id;
    select * into d from public.discord_members where discord_members.discord_id = i.provider_uid;
    context := public.member_access_context();
    if context is null or context->>'memberId' is distinct from m.id::text
       or jsonb_typeof(context->'permissions') is distinct from 'array' then
      raise exception 'missing-access-context';
    end if;
    effective_access := m.access_status;
    reason := context->>'blockReason';
    if effective_access = 'active' and reason is not null then effective_access := 'blocked'; end if;
    -- A stale active card cannot bypass a revoked Discord role/presence.
    if effective_access = 'active' and not coalesce((context->>'hasRequiredRole')::boolean, false) then
      effective_access := 'blocked';
      reason := coalesce(reason, case when coalesce(i.guild_present, false) then 'missing_redparty' else 'discord_left' end);
    end if;
    member := jsonb_build_object(
      'id', m.id, 'publicCode', m.public_code, 'access', effective_access,
      'markTag', m.mark_tag, 'markBg', m.mark_bg, 'markFg', m.mark_fg, 'tables', m.tables,
      'nick', coalesce(nullif(d.global_name,''),nullif(i.display_name,''),nullif(d.username,''),nullif(i.username,''),m.public_code),
      'via', coalesce(i.provider,'discord'), 'avatarUrl', coalesce(d.avatar_url,i.avatar_url),
      'permissions', context->'permissions', 'isRoot', context->'isRoot',
      'hasRequiredRole', context->'hasRequiredRole', 'blockReason', reason);
  end if;
  if m.id is null or effective_access <> 'active' then
    select status into request_status from public.club_join_requests
    where auth_user_id = uid and status in ('open','dismissed')
      and kind = case when m.id is null then 'join' else 'restore' end
    order by created_at desc, id desc limit 1;
  end if;
  return jsonb_build_object('authUserId',uid,'member',member,'discordCheck',discord_check,'requestStatus',request_status);
end;
$$;
revoke all on function public.load_member_entry() from public, anon;
grant execute on function public.load_member_entry() to authenticated;
