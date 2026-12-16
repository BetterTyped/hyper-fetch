-- Every kind of column the `postgres` and `postgrest` readers map, in a schema of its own so PostgREST's `api` schema
-- stays as its specs expect. It runs when the database starts, so PostgREST finds the schema, and again before the specs. `fixture.database.types.ts` is what `supabase gen types` writes for it, to compare the mapping with.
drop schema if exists codegen cascade;
create schema codegen;

create type codegen.post_status as enum ('draft', 'published', 'archived');
create domain codegen.email as text check (value like '%@%');

create table codegen.kitchen (
  id bigint generated always as identity primary key,
  uid uuid not null default gen_random_uuid(),
  title text not null,
  body text,
  status codegen.post_status not null default 'draft',
  tags text[] not null default '{}',
  scores integer[],
  meta jsonb,
  raw json not null default '{}',
  price numeric(10, 2),
  big bigint not null,
  small smallint,
  real_n real,
  dbl double precision,
  flag boolean not null default false,
  created_at timestamptz not null default now(),
  day date,
  t time,
  ttz timetz,
  ts timestamp,
  ival interval,
  addr inet,
  bin bytea,
  ch char(3),
  vc varchar(20),
  contact codegen.email,
  statuses codegen.post_status[],
  title_upper text generated always as (upper(title)) stored,
  pt point,
  oid_col oid,
  "Mixed Case" text
);
comment on table codegen.kitchen is 'Every column type the reader maps';
comment on column codegen.kitchen.title is 'The title shown in lists';

create table codegen.no_key (a integer, b text);

create table codegen.pair (
  left_id integer not null,
  right_id integer not null,
  primary key (left_id, right_id)
);

create table codegen.by_uuid (
  id uuid primary key default gen_random_uuid(),
  name text not null
);

create table codegen.serials (
  id serial primary key,
  label text not null default 'none'
);

create table codegen.json_key (
  doc jsonb primary key
);

-- A second enum, so enums are sorted by name
create type codegen.priority as enum ('low', 'high');

create table codegen.tasks (
  id integer primary key,
  priority codegen.priority not null default 'low'
);

create view codegen.kitchen_titles as select id, title from codegen.kitchen;

-- PostgREST lists the tables its anonymous role can read, and reloads its schema cache on this notification. The
-- in-process Postgres of `vitest run` has no PostgREST and no `web_anon` role.
do $$
begin
  if exists (select from pg_roles where rolname = 'web_anon') then
    grant usage on schema codegen to web_anon;
    grant select on all tables in schema codegen to web_anon;
  end if;
end
$$;
notify pgrst, 'reload schema';
