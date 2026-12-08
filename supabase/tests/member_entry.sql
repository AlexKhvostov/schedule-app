-- Synthetic fixtures only. Run against a fresh, disposable migrated database.
begin;
do $$
declare
  root_auth uuid := gen_random_uuid(); root_member uuid;
  own_auth uuid := gen_random_uuid(); own_member uuid;
  stranger_auth uuid := gen_random_uuid(); stranger_member uuid;
  new_auth uuid := gen_random_uuid(); fake_auth uuid := gen_random_uuid();
  required_role text; result jsonb; ctx jsonb; before_members integer;
begin
  if has_function_privilege('anon','public.load_member_entry()','execute')
     or has_schema_privilege('anon','entry_private','usage')
     or (select prosecdef from pg_proc where oid='public.load_member_entry()'::regprocedure) then
    raise exception 'Entry ACL or invoker boundary is incorrect';
  end if;
  select required_discord_role_id into required_role from public.club_settings where id;
  insert into auth.users(id,aud,role,email,created_at,updated_at) values
    (root_auth,'authenticated','authenticated','entry-root@example.invalid',now(),now()),
    (own_auth,'authenticated','authenticated','entry-own@example.invalid',now(),now()),
    (stranger_auth,'authenticated','authenticated','entry-stranger@example.invalid',now(),now()),
    (new_auth,'authenticated','authenticated','entry-new@example.invalid',now(),now()),
    (fake_auth,'authenticated','authenticated','entry-fake@example.invalid',now(),now());
  insert into public.members(auth_user_id,public_code,access_status)
    values(root_auth,'ENTRY-ROOT','active') returning id into root_member;
  insert into public.member_roles(member_id,role_id) values(root_member,'root');
  perform set_config('request.jwt.claim.sub',root_auth::text,true);
  update public.club_settings set self_create_card=false where id;
  insert into auth.identities(provider_id,user_id,identity_data,provider) values
    ('entry-own',own_auth,'{}','discord'),('entry-stranger',stranger_auth,'{}','discord'),('entry-new',new_auth,'{}','discord');
  insert into public.discord_members(discord_id,username,global_name,present,roles) values
    ('entry-own','Own','Public Own',true,jsonb_build_array(jsonb_build_object('id',required_role))),
    ('entry-stranger','Stranger','Private Stranger',true,jsonb_build_array(jsonb_build_object('id',required_role))),
    ('entry-new','New','New',true,jsonb_build_array(jsonb_build_object('id',required_role)));
  own_member := public.approve_club_profile('entry-own');
  stranger_member := public.approve_club_profile('entry-stranger');
  update public.members set auth_user_id=own_auth,tables=3,mark_tag='EO' where id=own_member;
  update public.members set auth_user_id=stranger_auth where id=stranger_member;
  select count(*) into before_members from public.members;
  -- A forged editable identity does not select another user's profile or role.
  perform set_config('request.jwt.claim.sub',own_auth::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',own_auth,'user_metadata',jsonb_build_object('provider_id','entry-stranger'))::text,true);
  execute 'set local role authenticated';
  result := public.load_member_entry(); ctx := public.member_access_context();
  if result->>'authUserId' <> own_auth::text or result#>>'{member,id}' <> own_member::text
     or result#>>'{member,nick}' <> 'Public Own' or result#>>'{member,tables}' <> '3'
     or result#>'{member,permissions}' is distinct from ctx->'permissions'
     or result#>>'{member,access}' <> 'active' or not (result#>>'{discordCheck,hasRequiredRole}')::boolean
     or result::text like '%Private Stranger%' then
    raise exception 'Own profile, permissions or identity boundary changed';
  end if;
  execute 'reset role';
  -- Manual blocks stay blocked and do not gain permissions.
  update public.members set access_status='blocked',block_reason='manual',blocked_at=now() where id=own_member;
  execute 'set local role authenticated';
  result := public.load_member_entry();
  if result#>>'{member,access}' <> 'blocked' or result#>>'{member,blockReason}' <> 'manual'
     or result#>'{member,permissions}' <> '[]'::jsonb then raise exception 'Manual block bypass'; end if;
  execute 'reset role';
  -- Even an inconsistent active card cannot bypass the required role/presence.
  update public.members set access_status='active',block_reason=null where id=own_member;
  update public.identities set discord_roles='[]' where member_id=own_member;
  execute 'set local role authenticated';
  result := public.load_member_entry();
  if result#>>'{member,access}' <> 'blocked' or (result#>>'{member,hasRequiredRole}')::boolean
     or result#>'{member,permissions}' <> '[]'::jsonb then raise exception 'Role revocation bypass'; end if;
  execute 'reset role';
  update public.identities set guild_present=false where member_id=own_member;
  execute 'set local role authenticated';
  result := public.load_member_entry();
  if result#>>'{member,access}' <> 'blocked' then raise exception 'Discord departure bypass'; end if;
  execute 'reset role';
  -- No profile: read the verified Discord snapshot and only this user's gate.
  insert into public.club_join_requests(kind,discord_id,auth_user_id,status) values
    ('join','entry-new',new_auth,'dismissed'),('join','entry-fake',fake_auth,'open');
  perform set_config('request.jwt.claim.sub',new_auth::text,true);
  execute 'set local role authenticated';
  result := public.load_member_entry();
  if result->'member' <> 'null'::jsonb or result->>'requestStatus' <> 'dismissed'
     or not (result#>>'{discordCheck,hasRequiredRole}')::boolean then raise exception 'Join gate mismatch'; end if;
  execute 'reset role';
  if (select count(*) from public.members) <> before_members then raise exception 'Read RPC created a card'; end if;
  -- Editable metadata without a verified Auth identity grants nothing.
  perform set_config('request.jwt.claim.sub',fake_auth::text,true);
  execute 'set local role authenticated';
  result := public.load_member_entry();
  if result->'discordCheck' <> 'null'::jsonb or result->'member' <> 'null'::jsonb then raise exception 'Forged identity accepted'; end if;
  execute 'reset role';
  -- Root keeps the same exception supplied by the existing access helper.
  perform set_config('request.jwt.claim.sub',root_auth::text,true);
  execute 'set local role authenticated';
  result := public.load_member_entry();
  if not (result#>>'{member,isRoot}')::boolean or result#>>'{member,access}' <> 'active' then raise exception 'Root contract changed'; end if;
  execute 'reset role';
  -- Missing/deleted Auth users fail, even if the SQL role is authenticated.
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  execute 'set local role authenticated';
  begin perform public.load_member_entry(); raise exception 'Missing user accepted';
  exception when insufficient_privilege then null; end;
  execute 'reset role';
  perform set_config('request.jwt.claim.sub','',true); perform set_config('request.jwt.claims','{}',true);
  execute 'set local role authenticated';
  begin perform public.load_member_entry(); raise exception 'Missing UID accepted';
  exception when insufficient_privilege then null; end;
  execute 'reset role';
end;
$$;
rollback;
