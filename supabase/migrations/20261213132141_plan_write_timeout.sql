-- Only bulk plan writes receive a longer budget. Existing locks, rights and
-- atomic receipt handling are unchanged; ordinary RPC limits stay unchanged.
alter function public.apply_schedule_plan(uuid, uuid) set statement_timeout = '60s';
alter function public.clear_plan_month(date, text, uuid) set statement_timeout = '60s';
