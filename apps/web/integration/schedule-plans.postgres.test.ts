/** Real data adapter + Supabase JS + HTTP + PostgreSQL RPCs.
 * The local HTTP bridge only replaces unavailable PostgREST/Auth; it is NOT
 * production-equivalent JWT/gateway/Realtime verification. Disposable DB only.
 */
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { applyPersonalPlan, clearPlanMonth, loadPersonalPlan, loadPlanMonthState, previewPersonalPlan, savePersonalPlan } from "../src/data/scheduleTemplates";
import { pendingPlanClear, pendingTemplate } from "../src/schedule/templates/pending";
import { emptyPlan } from "../src/schedule/templates/model";
import { ME } from "../src/schedule/marks";
import type { VariantCapacityMap } from "../src/schedule/capacity";

const database = process.env.TEST_DATABASE_URL || "";
const run = promisify(execFile);
const actor = randomUUID(), other = randomUUID(), auth = randomUUID(), otherAuth = randomUUID();
const source = { owner: actor, self: { ...ME, memberId: actor }, capacity: {} as VariantCapacityMap };
let server: Server, month: string, kind: string, dropResponse = "";
const requests: string[] = [];
const timings: { operation: string; ms: number; slots?: number }[] = [];
async function sql(query: string, authenticated = false) {
 const prefix = authenticated ? `set request.jwt.claim.sub='${auth}';set role authenticated;` : "";
 const { stdout } = await run(process.env.PSQL || "psql", ["-X","-q","-A","-t","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose","-d",database,"-c",prefix+query], { encoding:"utf-8", maxBuffer:16*1024*1024 });
 return stdout.trim().split("\n").at(-1) || "";
}
const quote = (v: unknown) => v === null ? "null" : "'" + (typeof v === "object" ? JSON.stringify(v) : String(v)).replaceAll("'", "''") + "'";
const methods = new Set(["load_schedule_plan","save_schedule_plan","load_plan_month_state","preview_schedule_plan","apply_schedule_plan","clear_plan_month"]);
async function count() { return Number(await sql(`select count(*) from public.occupancy where member_id='${actor}';`)); }
async function foreign() { return await sql(`select md5(coalesce(jsonb_agg(to_jsonb(o) order by id)::text,'')) from public.occupancy o where member_id<>'${actor}';`); }
async function sameMonthManual(half: number) { await sql(`select public.apply_own_slots('${kind}','${actor}',jsonb_build_array(jsonb_build_object('date',date '${month}-01'+8,'half',${half},'level',0,'tables',2)),'[]');`,true); }

beforeAll(async () => {
 const url = new URL(database);
 if (!['127.0.0.1','localhost'].includes(url.hostname) || !url.pathname.startsWith('/templates_')) throw Error('Disposable local templates_* database required');
 const storage=new Map<string,string>();vi.stubGlobal('sessionStorage',{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k)});
 await sql(`insert into auth.users(id,aud,role,email,created_at,updated_at) values('${auth}','authenticated','authenticated','http-plan-a@example.invalid',now(),now()),('${otherAuth}','authenticated','authenticated','http-plan-b@example.invalid',now(),now());
 insert into public.members(id,auth_user_id,public_code,access_status,mark_tag) values('${actor}','${auth}','RP-HTTPPLAN-A','active','HA'),('${other}','${otherAuth}','RP-HTTPPLAN-B','active','HB');
 insert into public.member_roles(member_id,role_id) values('${actor}','root');
 insert into public.players(member_id,room_id) select m.id,k.room_id from public.members m cross join public.schedule_kinds k where m.id in ('${actor}','${other}') on conflict do nothing;
 insert into public.player_limits(player_id,variant_id,limit_id) select p.id,k.variant_id,k.limit_id from public.players p join public.schedule_kinds k on k.room_id=p.room_id where p.member_id in ('${actor}','${other}') on conflict do nothing;`);
 // Switch to an ordinary player after fixture setup: no administrative bypass.
 await sql(`insert into public.discord_guild_roles(role_id,name) values('http-plan-player','HTTP fixture player');
 insert into public.discord_role_permissions(role_id,permission_code) values('http-plan-player','schedule');
 insert into public.discord_role_schedule_limits(role_id,variant_id,limit_id) values('http-plan-player','nitro','50'),('http-plan-player','nitro','100'),('http-plan-player','regular','50'),('http-plan-player','regular','100');
 insert into public.identities(member_id,provider,provider_uid,username,guild_present,discord_roles)
 select f.member,'discord',f.auth::text,'http-fixture',true,jsonb_build_array(jsonb_build_object('id',s.required_discord_role_id),jsonb_build_object('id','http-plan-player')) from public.club_settings s cross join (values('${actor}'::uuid,'${auth}'::uuid),('${other}'::uuid,'${otherAuth}'::uuid)) f(member,auth) where s.id;
`);

 month=await sql("select to_char(schedule_private.plan_target_month(),'YYYY-MM');");
 kind=await sql("select id from public.schedule_kinds where variant_id='nitro' and limit_id='50';");
 await sql("select public.save_schedule_filter_limits(array['50','100'],array['50','100']);",true);
 await sql(`select public.apply_own_slots('${kind}','${other}',jsonb_build_array(jsonb_build_object('date',date '${month}-01'+9,'half',21,'level',0,'tables',2),jsonb_build_object('date',date '${month}-01'+interval '1 month','half',0,'level',0,'tables',2)),'[]');`,true);
 await sql(`delete from public.member_roles where member_id='${actor}' and role_id='root';`);
 expect(await sql("select public.current_has_permission('schedule');",true)).toBe('t');
 server=createServer(async (req,res)=>{
  try {
   const method=req.url?.split('/').at(-1)||'';
   if(req.method!=='POST'||!methods.has(method)){res.writeHead(404).end();return;}
   let raw='';for await(const chunk of req) raw+=String(chunk);
   const args=Object.entries(JSON.parse(raw)).map(([key,value])=>{
    if(!/^p_[a-z_]+$/.test(key))throw Error('bad parameter');
    return key+'=>'+(key==='p_pairs'&&Array.isArray(value)?'array['+value.map(quote).join(',')+']::text[]':quote(value));
   }).join(',');requests.push(method);
   const result=await sql(`select public.${method}(${args});`,true);
   if(dropResponse===method){dropResponse='';req.socket.destroy();return;}
   res.writeHead(200,{'Content-Type':'application/json'}).end(result);
  }catch(error){
   const e=error as {stderr?:string};const match=e.stderr?.match(/ERROR:\s+([A-Z0-9]{5}):\s+([^\n]+)/);
   const code=match?.[1]||'XX000',message=match?.[2]||'bridge-failure';
   res.writeHead(code==='PT409'?409:code==='42501'?403:code==='PT422'?422:500,{'Content-Type':'application/json'}).end(JSON.stringify({code,message}));
  }
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const address=server.address();if(!address||typeof address==='string')throw Error('no address');
 vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL',`http://127.0.0.1:${address.port}`);vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY','isolated-fixture-key');
},30000);
afterAll(async()=>{if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));vi.unstubAllGlobals();vi.unstubAllEnvs();});

test('real adapter roundtrip: isolated drafts, conflicts, lost responses, idempotent apply and scoped clear',async()=>{
 const untouched=await foreign();
 let plan=await savePersonalPlan({...emptyPlan('month'),entries:[{day:10,start:20,end:24,variant:'nitro',limit:'50',tables:2}]},actor);
 expect(await count()).toBe(0);expect(await loadPersonalPlan('month',actor)).toEqual(plan);
 // Autosave committed but HTTP response lost: reconcile through the actual read RPC.
 dropResponse='save_schedule_plan';plan=await savePersonalPlan({...plan,entries:[...plan.entries,{day:11,start:20,end:22,variant:'regular',limit:'100',tables:3}]},actor);
 expect(plan.revision).toBe(2);expect(await count()).toBe(0);
 let preview=await previewPersonalPlan(plan,month,'free',source);
 expect(preview.cells.filter(c=>c.status==='add')).toHaveLength(5);
 expect(await count()).toBe(0);expect(await foreign()).toBe(untouched);
 // Changed plan invalidates a previously seen confirmation without any occupancy write.
 plan=await savePersonalPlan(plan,actor);
 await expect(applyPersonalPlan(preview,randomUUID(),source)).rejects.toThrow('schedule-conflict');expect(await count()).toBe(0);
 preview=await previewPersonalPlan(plan,month,'free',source);
 await sql(`update schedule_private.plan_previews set created_at=now()-interval '16 minutes' where id='${preview.id}';`);
 await expect(applyPersonalPlan(preview,randomUUID(),source)).rejects.toThrow('schedule-conflict');expect(await count()).toBe(0);
 preview=await previewPersonalPlan(plan,month,'free',source);
 await sql(`update public.members set access_status='blocked' where id='${actor}';`);
 await expect(applyPersonalPlan(preview,randomUUID(),source)).rejects.toThrow('plan-forbidden');expect(await count()).toBe(0);
 await sql(`update public.members set access_status='active' where id='${actor}';`);
 preview=await previewPersonalPlan(plan,month,'free',source);
 const op=randomUUID();dropResponse='apply_schedule_plan';
 await expect(applyPersonalPlan(preview,op,source)).rejects.toThrow('schedule-write-unknown');
 expect(await count()).toBe(5);expect(pendingTemplate(actor)?.operationId).toBe(op);
 const writesBefore=requests.filter(x=>x==='apply_schedule_plan').length;
 expect(await applyPersonalPlan(preview,op,source)).toBe(5);
 expect(requests.filter(x=>x==='apply_schedule_plan')).toHaveLength(writesBefore+1);
 expect(await count()).toBe(5);expect(pendingTemplate(actor)).toBeNull();expect(await foreign()).toBe(untouched);
 // A normal future-month own mark must survive clearing the target month.
 await sql(`select public.apply_own_slots('${kind}','${actor}',jsonb_build_array(jsonb_build_object('date',date '${month}-01'+interval '1 month 2 days','half',20,'level',0,'tables',2)),'[]');`,true);
 const state=await loadPlanMonthState(month,source),clearOp=randomUUID();expect(state.count).toBe(5);
 dropResponse='clear_plan_month';await expect(clearPlanMonth(state,clearOp,source)).rejects.toThrow('schedule-write-unknown');
 expect(await count()).toBe(1);expect(pendingPlanClear(actor)?.operationId).toBe(clearOp);
 await sameMonthManual(20);expect(await clearPlanMonth(state,clearOp,source)).toBe(5);expect(await count()).toBe(2);expect(pendingPlanClear(actor)).toBeNull();
 const stale=await loadPlanMonthState(month,source);await sameMonthManual(21);
 await expect(clearPlanMonth(stale,randomUUID(),source)).rejects.toThrow('schedule-conflict');expect(await count()).toBe(3);
 expect(await clearPlanMonth(await loadPlanMonthState(month,source),randomUUID(),source)).toBe(2);
 expect(await count()).toBe(1);expect(await foreign()).toBe(untouched);
 // Parallel limits survive autosave, independent whole-shift checks and exact apply.
 plan=await savePersonalPlan({...plan,entries:[
  {day:10,start:20,end:22,variant:'nitro',limit:'50',tables:2},
  {day:10,start:20,end:24,variant:'nitro',limit:'100',tables:3},
  {day:10,start:22,end:24,variant:'nitro',limit:'50',tables:4},
 ]},actor);
 expect((await loadPersonalPlan('month',actor)).entries).toEqual(plan.entries);
 preview=await previewPersonalPlan(plan,month,'whole',source);
 expect(preview.cells.filter(c=>c.status==='add')).toHaveLength(4);
 expect(preview.cells.filter(c=>c.status==='add').every(c=>c.limit==='100')).toBe(true);
 expect(preview.cells.filter(c=>c.limit==='50'&&c.status==='whole')).toHaveLength(3);
 preview=await previewPersonalPlan(plan,month,'free',source);
 expect(preview.cells.filter(c=>c.status==='add')).toHaveLength(7);
 expect(await applyPersonalPlan(preview,randomUUID(),source)).toBe(7);
 expect(await sql(`select count(*) from public.occupancy where member_id='${actor}' and slot_date=date '${month}-01'+9 and half=20;`)).toBe('2');
 expect(await clearPlanMonth(await loadPlanMonthState(month,source),randomUUID(),source)).toBe(7);
 expect(await count()).toBe(1);expect(await foreign()).toBe(untouched);
 // Four full parallel pairs: one RPC per operation, measured end to end via HTTP.
 plan=await savePersonalPlan({...plan,entries:Array.from({length:31},(_,i)=>(['nitro','regular'] as const).flatMap(variant=>['50','100'].map(limit=>({day:i+1,start:0,end:48,variant,limit,tables:2})))).flat()},actor);
 let started=performance.now();preview=await previewPersonalPlan(plan,month,'free',source);timings.push({operation:'preview full month',ms:Math.round(performance.now()-started)});
 const added=preview.cells.filter(c=>c.status==='add').length;started=performance.now();expect(await applyPersonalPlan(preview,randomUUID(),source)).toBe(added);timings.push({operation:'apply full month',ms:Math.round(performance.now()-started),slots:added});
 expect(await count()).toBe(added+1);started=performance.now();expect(await clearPlanMonth(await loadPlanMonthState(month,source),randomUUID(),source)).toBe(added);timings.push({operation:'read state + clear full month',ms:Math.round(performance.now()-started),slots:added});
 expect(await count()).toBe(1);expect(await foreign()).toBe(untouched);
 const metrics={timings,requests:requests.reduce<Record<string,number>>((counts,key)=>({...counts,[key]:(counts[key]||0)+1}),{})};
 if(process.env.PLAN_AUDIT_OUTPUT)writeFileSync(process.env.PLAN_AUDIT_OUTPUT,JSON.stringify(metrics,null,2));
 console.log(JSON.stringify(metrics));
},120000);
