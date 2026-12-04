-- =====================================================================
-- Rumia — Treino criado pelo Claude
-- =====================================================================
-- Correr DEPOIS de schema.sql, multitenant.sql, exercicios.sql,
-- plano-links.sql e eliminar-clubes.sql. É seguro re-executar.
--
-- PORQUÊ:
-- O treinador escolhe a intensidade e os aspetos a treinar, e o Claude devolve
-- um treino em blocos, cada bloco com a sua intensidade e uma animação no
-- campo. Isto guarda-se no plano de treino que JÁ existe — continua editável,
-- copiável e guardável na biblioteca como qualquer outro.
--
-- O ACESSO É UM INTERRUPTOR POR CLUBE, e não o módulo `ia` do plano: os
-- planos `trial`/`pro`/vazio mapeiam para Clube+ (fail-open, ver
-- `PLAN_ALIASES`), e isso dava chamadas pagas sem limite a qualquer clube em
-- demonstração. O interruptor nasce DESLIGADO e só o admin da plataforma o
-- liga (`admin_set_org_ai_training`).
--
-- NENHUM TEXTO DA FISIO SAI DO CLUBE: a Edge Function só manda contagens da
-- disponibilidade (`athlete_availability.status`), nunca `limitations`.
--
-- Fica REGISTO de cada chamada (`ai_generations`): é em cima dele que os
-- limites por clube se constroem quando a ferramenta abrir a outros.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Intensidade, aspetos e animação no plano
-- ---------------------------------------------------------------------
alter table training_plans add column if not exists intensity       text;
alter table training_plans add column if not exists focus           text[];
alter table training_plans add column if not exists ai_generated_at timestamptz;
alter table training_plans drop constraint if exists training_plans_intensity_check;
alter table training_plans add  constraint training_plans_intensity_check
  check (intensity is null or intensity in ('maxima','alta','media','baixa'));

-- `material` por bloco: a biblioteca já o tinha e o plano não — sem a coluna,
-- puxar da biblioteca (ou gravar um bloco do Claude) perdia o material.
alter table training_plan_items add column if not exists intensity text;
alter table training_plan_items add column if not exists animation jsonb;
alter table training_plan_items add column if not exists material  text;
alter table training_plan_items drop constraint if exists training_plan_items_intensity_check;
alter table training_plan_items add  constraint training_plan_items_intensity_check
  check (intensity is null or intensity in ('maxima','alta','media','baixa'));

-- A biblioteca copia também a intensidade e a animação (a regra da cópia).
alter table exercises add column if not exists intensity text;
alter table exercises add column if not exists animation jsonb;
alter table exercises drop constraint if exists exercises_intensity_check;
alter table exercises add  constraint exercises_intensity_check
  check (intensity is null or intensity in ('maxima','alta','media','baixa'));

-- ---------------------------------------------------------------------
-- 2. O interruptor por clube
-- ---------------------------------------------------------------------
alter table organizations add column if not exists ai_training_enabled boolean not null default false;

create or replace function public.admin_set_org_ai_training(p_org uuid, p_enabled boolean)
returns organizations
language plpgsql
security definer
set search_path = public
as $$
declare v_row organizations%rowtype;
begin
  if not is_platform_admin() then
    raise exception 'Sem permissão.';
  end if;
  update organizations
     set ai_training_enabled = coalesce(p_enabled, false)
   where id = p_org
   returning * into v_row;
  return v_row;
end;
$$;

-- A lista do painel da Plataforma passa a dizer quem tem o interruptor ligado.
-- (Mesmas colunas de eliminar-clubes.sql, mais esta no fim.)
drop function if exists public.admin_list_orgs();
create or replace function public.admin_list_orgs()
returns table (
  id uuid, name text, plan text, status text, trial_ends_at timestamptz,
  created_at timestamptz, owner_email text, users_count bigint,
  players_count bigint, teams_count bigint, last_activity timestamptz,
  ai_training_enabled boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, o.name, o.plan, o.status, o.trial_ends_at, o.created_at,
         u.email as owner_email,
         (select count(*) from profiles p  where p.org_id = o.id) as users_count,
         (select count(*) from players  pl where pl.org_id = o.id) as players_count,
         (select count(*) from teams    t  where t.org_id  = o.id) as teams_count,
         (select max(au.last_sign_in_at)
            from profiles p join auth.users au on au.id = p.id
           where p.org_id = o.id) as last_activity,
         o.ai_training_enabled
  from organizations o
  left join auth.users u on u.id = o.owner_id
  where is_platform_admin()
  order by o.created_at desc;
$$;

-- ---------------------------------------------------------------------
-- 3. Registo de cada chamada ao Claude
-- ---------------------------------------------------------------------
create table if not exists ai_generations (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid references organizations(id) on delete cascade default current_org_id(),
  user_id       uuid references auth.users(id) on delete set null,
  event_id      uuid references events(id) on delete set null,
  action        text not null check (action in ('plan','animate','swap')),
  model         text,
  input_tokens  integer,
  output_tokens integer,
  ok            boolean not null,
  error         text,
  created_at    timestamptz not null default now()
);
create index if not exists idx_ai_generations_org on ai_generations (org_id, created_at desc);

alter table ai_generations enable row level security;

-- Isolamento por clube; o admin da plataforma vê todos (é ele quem paga).
drop policy if exists tenant_isolation on ai_generations;
create policy tenant_isolation on ai_generations as restrictive for all to authenticated
  using (org_id = current_org_id() or is_platform_admin())
  with check (org_id = current_org_id());

-- Leitura: coordenador do clube e admin da plataforma. SEM política de
-- escrita: só a Edge Function escreve, com a chave de serviço.
drop policy if exists "aig_read" on ai_generations;
create policy "aig_read" on ai_generations for select to authenticated
  using (app_role() = 'coordenador' or is_platform_admin());
