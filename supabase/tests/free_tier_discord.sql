-- Full roster semantics and physical no-op writes. All fixture changes roll back.
begin;
do $$
declare
  mid uuid; root_mid uuid; stable_tid tid; role_tid tid; identity_tid tid;
  roster jsonb; roles jsonb; required_role text;
  guild jsonb := '{"id":"free-tier-guild","name":"Fixture","member_count":2}';
  before_runs bigint;
begin
  if not exists(select 1 from cron.job where jobname='external-api-snapshots-prune'
    and schedule='37 * * * *') then
    raise exception 'hourly snapshot safety sweep missing';
  end if;
  -- Use the configured role without bypassing the staff-only settings trigger.
  select required_discord_role_id into strict required_role from club_settings where id;
  roles := jsonb_build_array(jsonb_build_object('id',required_role,'name','Fixture'));
  insert into members(public_code,mark_tag,access_status) values('RP-FREE-TEST','FQ','active') returning id into mid;
  insert into members(public_code,mark_tag,access_status) values('RP-FREE-ROOT','FR','active') returning id into root_mid;
  insert into member_roles(member_id,role_id) values(root_mid,'root');
  insert into identities(member_id,provider,provider_uid,username) values
    (mid,'discord','free-tier-person','Fixture'), (root_mid,'discord','free-tier-root','Root');
  roster := jsonb_build_array(
    jsonb_build_object('discord_id','free-tier-person','username','Fixture','roles',roles),
    jsonb_build_object('discord_id','free-tier-root','username','Root','roles',roles));
  perform replace_discord_roster(guild,roster,roles);
  select ctid into stable_tid from discord_members where discord_id='free-tier-person';
  select ctid into role_tid from discord_guild_roles where role_id=required_role;
  select ctid into identity_tid from identities where member_id=mid;
  select count(*) into before_runs from discord_sync_runs;
  perform replace_discord_roster(guild,roster,roles);
  if (select ctid from discord_members where discord_id='free-tier-person')<>stable_tid
    or (select ctid from discord_guild_roles where role_id=required_role)<>role_tid
    or (select ctid from identities where member_id=mid)<>identity_tid then
    raise exception 'unchanged Discord data was physically rewritten';
  end if;
  if (select access_status from members where id=mid)<>'active'
    or not (select present from discord_members where discord_id='free-tier-person') then
    raise exception 'unchanged participant was falsely removed';
  end if;
  if (select count(*) from discord_sync_runs)<>before_runs+1 then
    raise exception 'complete run heartbeat was lost';
  end if;
  -- Identity can be repaired even when its Discord source row did not change.
  update identities set username='stale' where member_id=mid;
  perform replace_discord_roster(guild,roster,roles);
  if (select username from identities where member_id=mid)<>'Fixture' then
    raise exception 'identity mirror not repaired';
  end if;
  roster := jsonb_set(roster,'{0,username}','"Renamed"');
  perform replace_discord_roster(guild,roster,roles);
  if (select username from identities where member_id=mid)<>'Renamed' then
    raise exception 'changed identity not mirrored';
  end if;
  roster := jsonb_set(roster,'{0,roles}','[]');
  perform replace_discord_roster(guild,roster,roles);
  if (select block_reason from members where id=mid) is distinct from 'missing_redparty' then
    raise exception 'lost role did not revoke access';
  end if;
  update members set access_status='active' where id=mid;
  perform replace_discord_roster(guild,jsonb_build_array(roster->1),roles);
  if (select block_reason from members where id=mid) is distinct from 'discord_left'
    or (select guild_present from identities where member_id=mid) then
    raise exception 'departed participant not blocked';
  end if;
  -- Returning does not silently restore manually/admin-blocked access.
  roster := jsonb_set(roster,'{0,roles}',roles);
  perform replace_discord_roster(guild,roster,roles);
  if not (select guild_present from identities where member_id=mid)
    or (select access_status from members where id=mid)<>'blocked' then
    raise exception 'return changed access policy';
  end if;
  -- Root exception survives a complete snapshot where root is absent.
  perform replace_discord_roster(guild,jsonb_build_array(roster->0),roles);
  if (select access_status from members where id=root_mid)<>'active' then
    raise exception 'root was blocked';
  end if;
  begin
    perform replace_discord_roster(guild,'[]',roles);
    raise exception 'empty roster accepted';
  exception when raise_exception then
    if sqlerrm <> 'incomplete discord roster' then raise; end if;
  end;
end;
$$;
rollback;
