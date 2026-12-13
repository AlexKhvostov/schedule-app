"""Two real PostgreSQL sessions. Run ONLY against a disposable local database.

TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:57939/templates_concurrency
PSQL may point to a local psql executable. Fixtures intentionally remain in this
dedicated database so failed assertions can be inspected; no production access.
"""
import json
import os
import subprocess
from urllib.parse import urlparse

url = os.environ["TEST_DATABASE_URL"]
parsed = urlparse(url)
if parsed.hostname not in ("localhost", "127.0.0.1") or not parsed.path.startswith("/templates_"):
    raise SystemExit("Use a disposable local templates_* database")
command = [os.environ.get("PSQL", "psql"), "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-d", url]


def query(sql, check=True):
    result = subprocess.run(command, input=sql, text=True, encoding="utf-8", capture_output=True)
    if check and result.returncode:
        raise AssertionError(result.stderr)
    return result


fixture = query("""
create temporary table fixture as select gen_random_uuid() auth_id;
insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
 select '00000000-0000-0000-0000-000000000000',auth_id,'authenticated','authenticated','plan-race@example.invalid','',now(),now(),now() from fixture;
insert into public.members(auth_user_id,public_code,access_status,mark_tag) select auth_id,'RP-PLANRACE','active','PR' from fixture;
insert into public.member_roles(member_id,role_id) select id,'root' from public.members where public_code='RP-PLANRACE';
insert into public.players(member_id,room_id) select m.id,k.room_id from public.members m cross join public.schedule_kinds k
 where m.public_code='RP-PLANRACE' and k.variant_id='nitro' and k.limit_id='50' on conflict do nothing;
insert into public.player_limits(player_id,variant_id,limit_id) select p.id,'nitro','50' from public.players p join public.members m on m.id=p.member_id where m.public_code='RP-PLANRACE' on conflict do nothing;
select jsonb_build_object('auth',m.auth_user_id,'member',m.id,'kind',k.id) from public.members m cross join public.schedule_kinds k
 where m.public_code='RP-PLANRACE' and k.variant_id='nitro' and k.limit_id='50';
""").stdout.strip()
ids = json.loads(fixture)
auth = f"select set_config('request.jwt.claim.sub','{ids['auth']}',false); set role authenticated;"
query(auth + "select public.save_schedule_filter_limits(array['50'],array['50']); select public.save_schedule_plan('month',0,'[{\"day\":10,\"start\":20,\"end\":24,\"variant\":\"nitro\",\"limit\":\"50\",\"tables\":2}]');")


def preview(month):
    lines = query(auth + f"select public.preview_schedule_plan('month',1,'{month}','free');").stdout.splitlines()
    return json.loads(lines[-1])["id"]


def held(sql):
    process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8")
    process.stdin.write(sql + "select 'LOCKED'; select pg_sleep(1); commit;\n")
    process.stdin.close()
    for line in process.stdout:
        if line.strip() == "LOCKED":
            return process
    raise AssertionError(process.stderr.read())


def target(month):
    query(f"create or replace function schedule_private.plan_target_month() returns date language sql volatile set search_path='' as $$select date '{month}'$$;")


target("2035-01-01")
first = preview("2035-01-01")
manual = held(auth + f"begin; select public.apply_own_slots('{ids['kind']}','{ids['member']}','[{{\"date\":\"2035-01-10\",\"half\":23,\"level\":0,\"tables\":2}}]','[]');")
attempt = query(auth + f"select public.apply_schedule_plan('{first}',gen_random_uuid());", check=False)
assert attempt.returncode and "plan-month-has-marks" in attempt.stderr, attempt
assert manual.wait(timeout=10) == 0, manual.stderr.read()
assert query("select count(*) from public.occupancy where slot_date='2035-01-10';").stdout.strip() == "1", "template partially committed"
print("PASS: manual commits first -> whole template rejected, zero template seats", flush=True)

target("2035-02-01")
second = preview("2035-02-01")
template = held(auth + f"begin; select public.apply_schedule_plan('{second}',gen_random_uuid());")
manual = query(auth + f"select public.apply_schedule_edit_v2(gen_random_uuid(),'{ids['kind']}','{ids['member']}', '[{{\"date\":\"2035-02-10\",\"half\":23,\"level\":0,\"tables\":3}}]','[]','[]','[{{\"date\":\"2035-02-10\",\"half\":23,\"level\":0,\"member_id\":null,\"tables\":null}}]');", check=False)
assert manual.returncode and "schedule-conflict" in manual.stderr, manual
assert template.wait(timeout=10) == 0, template.stderr.read()
assert query("select count(*) from public.occupancy where slot_date='2035-02-10' and tables=2;").stdout.strip() == "4"
print("PASS: template commits first -> stale manual v2 edit rejected; four confirmed seats intact", flush=True)


state = json.loads(query(auth + "select public.load_plan_month_state('2035-02-01');").stdout.splitlines()[-1])
manual = held(auth + f"begin; select public.apply_own_slots('{ids['kind']}','{ids['member']}','[{{\"date\":\"2035-02-11\",\"half\":20,\"level\":0,\"tables\":2}}]','[]');")
clear = query(auth + f"select public.clear_plan_month('2035-02-01','{state['token']}',gen_random_uuid());", check=False)
assert clear.returncode and "schedule-conflict" in clear.stderr, clear
assert manual.wait(timeout=10) == 0, manual.stderr.read()
assert query("select count(*) from public.occupancy where slot_date between '2035-02-01' and '2035-02-28';").stdout.strip() == "5"
print("PASS: manual commits first -> stale bulk clear rejected, all five seats intact", flush=True)

state = json.loads(query(auth + "select public.load_plan_month_state('2035-02-01');").stdout.splitlines()[-1])
clear = held(auth + f"begin; select public.clear_plan_month('2035-02-01','{state['token']}',gen_random_uuid());")
manual = query(auth + f"select public.apply_schedule_edit_v2(gen_random_uuid(),'{ids['kind']}','{ids['member']}', '[]','[{{\"date\":\"2035-02-10\",\"half\":23,\"level\":0}}]','[]','[{{\"date\":\"2035-02-10\",\"half\":23,\"level\":0,\"member_id\":\"{ids['member']}\",\"tables\":2}}]');", check=False)
assert manual.returncode and "schedule-conflict" in manual.stderr, manual
assert clear.wait(timeout=10) == 0, clear.stderr.read()
assert query("select count(*) from public.occupancy where slot_date between '2035-02-01' and '2035-02-28';").stdout.strip() == "0"
print("PASS: clear commits first -> stale manual edit rejected, no resurrection", flush=True)

# Two concurrent copies of one logical operation must share a single receipt.
target("2035-03-01")
third = preview("2035-03-01")
op = json.loads(query("select to_json(gen_random_uuid());").stdout.strip())
first_apply = held(auth + f"begin; select public.apply_schedule_plan('{third}','{op}');")
retry = query(auth + f"select public.apply_schedule_plan('{third}','{op}');")
assert retry.stdout.splitlines()[-1] == "4", retry
assert first_apply.wait(timeout=10) == 0, first_apply.stderr.read()
assert query("select count(*) from public.occupancy where slot_date between '2035-03-01' and '2035-03-31';").stdout.strip() == "4"
print("PASS: concurrent same operation apply -> one batch and same receipt", flush=True)

state = json.loads(query(auth + "select public.load_plan_month_state('2035-03-01');").stdout.splitlines()[-1])
clear_op = json.loads(query("select to_json(gen_random_uuid());").stdout.strip())
first_clear = held(auth + f"begin; select public.clear_plan_month('2035-03-01','{state['token']}','{clear_op}');")
retry = query(auth + f"select public.clear_plan_month('2035-03-01','{state['token']}','{clear_op}');")
assert retry.stdout.splitlines()[-1] == "4", retry
assert first_clear.wait(timeout=10) == 0, first_clear.stderr.read()
assert query("select count(*) from public.occupancy where slot_date between '2035-03-01' and '2035-03-31';").stdout.strip() == "0"
print("PASS: concurrent same operation clear -> one delete and same receipt", flush=True)

target("2035-04-01")
fourth = preview("2035-04-01")
first_apply = held(auth + f"begin; select public.apply_schedule_plan('{fourth}',gen_random_uuid());")
second_apply = query(auth + f"select public.apply_schedule_plan('{fourth}',gen_random_uuid());",check=False)
assert second_apply.returncode and 'plan-month-has-marks' in second_apply.stderr, second_apply
assert first_apply.wait(timeout=10) == 0, first_apply.stderr.read()
assert query("select count(*) from public.occupancy where slot_date between '2035-04-01' and '2035-04-30';").stdout.strip() == "4"
print("PASS: two different operations on one preview -> only one complete batch", flush=True)
