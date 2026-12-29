create table public.jarvis_drivenest_members (
 user_id uuid primary key references auth.users(id) on delete cascade,
 role text not null check(role in ('owner','manager')),
 active boolean not null default true,
 permissions jsonb not null default '{"orders":true,"products":true,"customers":true,"finance":true,"research":true,"marketing":true,"tasks":true,"activity":true}'::jsonb,
 updated_at timestamptz not null default now()
);
create table public.jarvis_drivenest_records (
 id text primary key,
 kind text not null check(kind in ('finance','research','marketing','tasks','activity','chat','memory')),
 subject_id uuid references auth.users(id) on delete cascade,
 document jsonb not null default '{}'::jsonb,
 version bigint not null default 1 check(version>0),
 updated_at timestamptz not null default now(),
 check ((kind in ('chat','memory') and subject_id is not null and id=kind||':'||subject_id::text) or (kind in ('finance','research','marketing','tasks','activity') and subject_id is null and id=kind))
);
alter table public.jarvis_drivenest_members enable row level security;
alter table public.jarvis_drivenest_records enable row level security;
revoke all on public.jarvis_drivenest_members,public.jarvis_drivenest_records from public,anon,authenticated;
grant select on public.jarvis_drivenest_members,public.jarvis_drivenest_records to authenticated;
grant select,insert,update,delete on public.jarvis_drivenest_members,public.jarvis_drivenest_records to service_role;
create policy drivenest_members_own_read on public.jarvis_drivenest_members for select to authenticated using (user_id=(select auth.uid()));
create policy drivenest_records_scoped_read on public.jarvis_drivenest_records for select to authenticated using (
 exists (select 1 from public.jarvis_drivenest_members m where m.user_id=(select auth.uid()) and m.active
 and ((jarvis_drivenest_records.subject_id=m.user_id and jarvis_drivenest_records.kind in ('chat','memory'))
 or (jarvis_drivenest_records.subject_id is null and (m.role='owner' or coalesce(m.permissions->>jarvis_drivenest_records.kind,'false')='true'))))
);
insert into public.jarvis_drivenest_members(user_id,role)
 select id,case when lower(email)='christiangoller99@gmail.com' then 'owner' else 'manager' end from auth.users
 where lower(email) in ('christiangoller99@gmail.com','tgoller02@gmail.com') and email_confirmed_at is not null;
do $$ begin if (select count(*) from public.jarvis_drivenest_members where active)<>2 then raise exception 'Expected two verified DriveNest accounts'; end if; end $$;
insert into public.jarvis_drivenest_records(id,kind,document) values
 ('finance','finance','{"splitBps":6000,"revenues":[],"expenses":[],"reserves":0}'::jsonb),
 ('research','research','{"items":[]}'::jsonb),('marketing','marketing','{"items":[]}'::jsonb),('tasks','tasks','{"items":[]}'::jsonb),('activity','activity','{"items":[]}'::jsonb);
insert into public.jarvis_drivenest_records(id,kind,subject_id,document)
 select kind||':'||m.user_id::text,kind,m.user_id,'{"items":[]}'::jsonb from public.jarvis_drivenest_members m cross join (values ('chat'),('memory')) k(kind);
