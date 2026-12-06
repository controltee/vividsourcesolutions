-- 010_conversion_architecture.sql
-- Adds homepage curation flag on projects and a structured inquiries table
-- for project briefs submitted from /contact.

alter table public.projects
  add column if not exists is_featured boolean not null default false;

create table if not exists public.inquiries (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  organization text,
  services text[] not null default '{}',
  idea_stage text,
  budget_range text,
  timeline text,
  message text not null,
  status text not null default 'new',
  created_at timestamptz not null default now()
);

alter table public.inquiries enable row level security;

drop policy if exists "Anyone can submit an inquiry" on public.inquiries;
create policy "Anyone can submit an inquiry"
  on public.inquiries
  for insert
  to anon, authenticated
  with check (true);

drop policy if exists "Authenticated users can manage inquiries" on public.inquiries;
create policy "Authenticated users can manage inquiries"
  on public.inquiries
  for all
  to authenticated
  using (true)
  with check (true);