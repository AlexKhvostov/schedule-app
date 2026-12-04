-- Freshness is recorded once in discord_guild/discord_sync_runs, not on every child row.
-- Determine absence from the complete input, never from last_sync_id of unchanged rows.
create or replace function public.replace_discord_roster(
  p_guild jsonb,
  p_members jsonb,
  p_roles jsonb
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  ts timestamptz := now();
  sync_id uuid := gen_random_uuid();
  fetched integer;
  expected integer;
  required_role text;
begin
  if jsonb_typeof(p_members) is distinct from 'array'
     or jsonb_array_length(p_members) = 0
     or jsonb_typeof(p_roles) is distinct from 'array' then
    raise exception 'incomplete discord roster';
  end if;

  fetched := jsonb_array_length(p_members);
  expected := nullif(p_guild ->> 'member_count', '')::integer;
  select required_discord_role_id into required_role from club_settings where id;

  insert into discord_sync_runs (id, started_at, fetched_count, expected_count, status)
  values (sync_id, ts, fetched, expected, 'running');

  insert into discord_guild (id, name, icon_url, member_count, online_count, synced_at)
  values (
    p_guild ->> 'id',
    coalesce(p_guild ->> 'name', 'Discord'),
    nullif(p_guild ->> 'icon_url', ''),
    expected,
    nullif(p_guild ->> 'online_count', '')::integer,
    ts
  )
  on conflict (id) do update set
    name = excluded.name,
    icon_url = excluded.icon_url,
    member_count = excluded.member_count,
    online_count = excluded.online_count,
    synced_at = excluded.synced_at;

  update discord_guild_roles
  set present = false, synced_at = ts
  where present and not exists (
    select 1 from jsonb_array_elements(p_roles) role
    where role->>'id'=discord_guild_roles.role_id and coalesce(role->>'name','')<>'@everyone'
  );

  insert into discord_guild_roles (role_id, name, color, position, managed, present, synced_at)
  select
    r ->> 'id',
    coalesce(r ->> 'name', ''),
    nullif(r ->> 'color', ''),
    coalesce(nullif(r ->> 'position', '')::integer, 0),
    coalesce((r ->> 'managed')::boolean, false),
    true,
    ts
  from jsonb_array_elements(p_roles) r
  where coalesce(r ->> 'id', '') <> ''
    and coalesce(r ->> 'name', '') <> '@everyone'
  on conflict (role_id) do update set
    name = excluded.name,
    color = excluded.color,
    position = excluded.position,
    managed = excluded.managed,
    present = true,
    synced_at = excluded.synced_at
  where (discord_guild_roles.name, discord_guild_roles.color, discord_guild_roles.position,
         discord_guild_roles.managed, discord_guild_roles.present)
    is distinct from (excluded.name, excluded.color, excluded.position, excluded.managed, true);

  insert into discord_members (
    discord_id, username, global_name, guild_nick, avatar_url, bot,
    joined_at, roles, synced_at, present, last_seen_at, left_at, last_sync_id
  )
  select
    m ->> 'discord_id',
    coalesce(m ->> 'username', ''),
    nullif(m ->> 'global_name', ''),
    nullif(m ->> 'guild_nick', ''),
    nullif(m ->> 'avatar_url', ''),
    coalesce((m ->> 'bot')::boolean, false),
    nullif(m ->> 'joined_at', '')::timestamptz,
    coalesce(m -> 'roles', '[]'::jsonb),
    ts,
    true,
    ts,
    null,
    sync_id
  from jsonb_array_elements(p_members) m
  where coalesce(m ->> 'discord_id', '') <> ''
  on conflict (discord_id) do update set
    username = excluded.username,
    global_name = excluded.global_name,
    guild_nick = excluded.guild_nick,
    avatar_url = excluded.avatar_url,
    bot = excluded.bot,
    joined_at = excluded.joined_at,
    roles = excluded.roles,
    synced_at = excluded.synced_at,
    present = true,
    last_seen_at = excluded.last_seen_at,
    left_at = null,
    last_sync_id = excluded.last_sync_id
  where (discord_members.username, discord_members.global_name, discord_members.guild_nick,
         discord_members.avatar_url, discord_members.bot, discord_members.joined_at,
         discord_members.roles, discord_members.present, discord_members.left_at)
    is distinct from (excluded.username, excluded.global_name, excluded.guild_nick,
         excluded.avatar_url, excluded.bot, excluded.joined_at, excluded.roles, true, null::timestamptz);

  -- Mirror every Discord-owned field for people present in this complete run.
  update identities i
  set
    username = d.username,
    display_name = d.global_name,
    guild_nick = d.guild_nick,
    avatar_url = d.avatar_url,
    discord_roles = d.roles,
    guild_present = true,
    guild_left_at = null,
    updated_at = ts
  from discord_members d
  where i.provider = 'discord'
    and i.provider_uid = d.discord_id
    and exists (select 1 from jsonb_array_elements(p_members) p where p->>'discord_id'=d.discord_id)
    and (i.username, i.display_name, i.guild_nick, i.avatar_url, i.discord_roles,
         i.guild_present, i.guild_left_at)
      is distinct from (d.username, d.global_name, d.guild_nick, d.avatar_url, d.roles,
                        true, null::timestamptz);

  -- Missing from a complete run: preserve every stored field, only mark left.
  update discord_members
  set
    present = false,
    left_at = coalesce(left_at, ts)
  where present and not exists (
    select 1 from jsonb_array_elements(p_members) p where p->>'discord_id'=discord_members.discord_id
  );

  update members m
  set
    access_status = 'blocked',
    block_reason = 'discord_left',
    blocked_at = ts,
    approved_at = null
  from identities i
  where i.member_id = m.id
    and i.provider = 'discord'
    and not member_is_root(m.id)
    and m.access_status = 'active'
    and not exists (
      select 1 from discord_members d
      where d.discord_id = i.provider_uid and d.present
    );

  update identities i
  set
    guild_present = false,
    guild_left_at = coalesce(guild_left_at, ts)
  where i.provider = 'discord'
    and (i.guild_present is distinct from false or i.guild_left_at is null)
    and not exists (
      select 1 from discord_members d
      where d.discord_id = i.provider_uid and d.present
    );

  update members m
  set
    access_status = 'blocked',
    block_reason = 'missing_redparty',
    blocked_at = ts,
    approved_at = null
  from identities i
  where i.member_id = m.id
    and i.provider = 'discord'
    and i.guild_present
    and not member_is_root(m.id)
    and m.access_status = 'active'
    and not exists (
      select 1 from jsonb_array_elements(i.discord_roles) r
      where r ->> 'id' = required_role
    );

  update discord_sync_runs
  set completed_at = now(), status = 'completed'
  where id = sync_id;
end;
$$;

comment on column public.discord_members.last_sync_id is
  'Run which last changed this row. Current complete roster freshness: discord_guild.synced_at / discord_sync_runs.';
comment on column public.discord_members.last_seen_at is
  'Last per-row observation written on change or individual check; unchanged present rows are confirmed by discord_guild.synced_at.';

-- Cursor validity is checked at read time and per-client expired pages are cleaned on creation.
-- Keep a global safety sweep hourly instead of 288 empty runs per day.
select cron.schedule('external-api-snapshots-prune', '37 * * * *',
  $$select external_api_private.prune_snapshots()$$);
