-- =====================================================================
-- Autoavaliação pós-jogo — a atleta diz como lhe correu, nas 12h a seguir
-- =====================================================================
-- Corre DEPOIS de schema.sql, multitenant.sql, comunicacao.sql,
-- qrcode-presencas.sql (club_now) e musculacao.sql (event_roster_ids).
-- É idempotente: pode correr-se mais do que uma vez.
--
-- O Scout diz o que aconteceu; não diz como a atleta o viveu. Quatro
-- perguntas, respondidas com toques no telemóvel, nas 12 horas a seguir ao
-- jogo — enquanto o jogo ainda está na cabeça dela:
--   1. Como te sentiste? (1 a 5, de 😣 a 😄)
--   2. O que correu melhor? (um fundamento)
--   3. O que queres melhorar? (um fundamento)
--   4. Uma frase ao treinador (opcional)
--
-- O treinador lê-as ao lado do Scout desse jogo: "ela acha que recebeu mal,
-- o scout diz 70% de boas" é a conversa mais útil da semana.
--
-- Decisões:
--   • A JANELA é do servidor: abre quando o jogo acaba (hora de fim, ou duas
--     horas depois do início) e fecha 12 horas depois. Passada a janela já
--     não é uma autoavaliação do jogo, é uma reconstrução — e a app só
--     mostra o cartão enquanto ela estiver aberta.
--   • Responde quem foi CONVOCADA; sem convocatória, o plantel da equipa.
--     Perguntar "como te correu o jogo" a quem não foi ao jogo é dizer-lhe
--     que ninguém reparou que não foi.
--   • Só se escreve pela RPC `submit_self_review` (security definer, filtra
--     org_id à mão); a tabela não tem política de escrita. Dentro da janela
--     pode mudar-se a resposta: é dela.
--   • Quem LÊ: a própria, o coordenador e o treinador das equipas que treina.
--     A direção fica de fora — é uma conversa entre a atleta e quem a treina.
--   • O aviso à atleta sai UMA vez por jogo (`self_review_prompts` guarda os
--     jogos já avisados), por pg_cron, a cada 15 minutos.
--   • A frase ao treinador avisa-o (é uma mensagem para ele); as caras e os
--     fundamentos não — vinte notificações por jogo ensinavam-no a ignorar
--     o sino.

-- ---------------------------------------------------------------------
-- 1. Tabela
-- ---------------------------------------------------------------------
create table if not exists game_self_reviews (
  id         uuid        primary key default gen_random_uuid(),
  org_id     uuid        not null default current_org_id() references organizations(id) on delete cascade,
  event_id   uuid        not null references events(id)  on delete cascade,
  player_id  uuid        not null references players(id) on delete cascade,
  feeling    smallint    not null check (feeling between 1 and 5),
  best       text        check (best    in ('RECEPTION','DEFENSE','SETTING','ATTACK','SERVICE','BLOCK')),
  improve    text        check (improve in ('RECEPTION','DEFENSE','SETTING','ATTACK','SERVICE','BLOCK')),
  note       text        check (char_length(note) <= 280),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, player_id)
);
create index if not exists idx_self_reviews_event  on game_self_reviews (event_id);
create index if not exists idx_self_reviews_player on game_self_reviews (player_id);
create index if not exists idx_self_reviews_org    on game_self_reviews (org_id);

alter table game_self_reviews enable row level security;

drop policy if exists tenant_isolation on game_self_reviews;
create policy tenant_isolation on game_self_reviews as restrictive for all to authenticated
  using (org_id = current_org_id()) with check (org_id = current_org_id());

drop policy if exists "gsr_read" on game_self_reviews;
create policy "gsr_read" on game_self_reviews for select to authenticated
  using (
    app_role() = 'coordenador'
    OR player_id = athlete_player_id()
    OR (app_role() = 'treinador' AND event_id in (
      select e.id from events e where e.team_id in (select trainer_team_ids())
    ))
  );
-- Sem políticas de escrita: só a RPC escreve.

-- Os jogos cuja atleta já foi avisada (o pg_cron não avisa duas vezes).
create table if not exists self_review_prompts (
  event_id uuid        primary key references events(id) on delete cascade,
  org_id   uuid        not null references organizations(id) on delete cascade,
  sent_at  timestamptz not null default now()
);
alter table self_review_prompts enable row level security;
-- Sem políticas: só as funções (security definer) lhe tocam.

-- ---------------------------------------------------------------------
-- 2. A janela e quem responde
-- ---------------------------------------------------------------------
-- Hora local do clube (o pg_cron não tem sessão, por isso não usa o
-- club_now(), que lê o clube de quem chama).
create or replace function public.org_now(p_org uuid)
returns timestamp language sql stable security definer set search_path = public as $$
  select (now() at time zone coalesce(
    (select nullif(trim(s.timezone), '') from settings s where s.org_id = p_org limit 1),
    'Europe/Lisbon'))::timestamp;
$$;

-- Abre quando o jogo acaba (hora de fim; sem ela, duas horas depois do
-- início; sem hora nenhuma, às 20h do dia) e fecha 12 horas depois.
create or replace function public.self_review_opens(p_event events)
returns timestamp language sql immutable as $$
  select case
    when p_event.end_time ~ '^\d{2}:\d{2}'
      then p_event.date + substr(p_event.end_time, 1, 5)::time
    when p_event.time ~ '^\d{2}:\d{2}'
      then p_event.date + substr(p_event.time, 1, 5)::time + interval '2 hours'
    else p_event.date + time '20:00'
  end;
$$;

-- Quem responde: as convocadas; sem convocatória (ou vazia), o plantel.
create or replace function public.self_review_roster(p_event events)
returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(
    (select array_agg(sp.player_id)
       from squads sq
       join squad_players sp on sp.squad_id = sq.id
       join players p on p.id = sp.player_id and p.archived_at is null
      where sq.event_id = p_event.id),
    event_roster_ids(p_event));
$$;

-- ---------------------------------------------------------------------
-- 3. A atleta responde
-- ---------------------------------------------------------------------
create or replace function public.submit_self_review(
  p_event_id uuid,
  p_feeling  integer,
  p_best     text default null,
  p_improve  text default null,
  p_note     text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org    uuid := current_org_id();
  v_player players%rowtype;
  v_event  events%rowtype;
  v_row    game_self_reviews%rowtype;
  v_before text;
  v_opens  timestamp;
  v_note   text := nullif(trim(coalesce(p_note, '')), '');
  v_now    timestamp;
  uid      uuid;
begin
  if p_feeling is null or p_feeling not between 1 and 5 then
    raise exception 'Escolhe como te sentiste.';
  end if;

  select * into v_player from players
   where user_id = auth.uid() and archived_at is null and org_id = v_org
   limit 1;
  if not found then
    raise exception 'A tua conta não está associada a nenhum atleta.';
  end if;

  select * into v_event from events
   where id = p_event_id and archived_at is null and org_id = v_org and type = 'jogo';
  if not found then
    raise exception 'Jogo não encontrado.';
  end if;

  if not (v_player.id = any(self_review_roster(v_event))) then
    raise exception 'Este jogo não é teu.';
  end if;

  v_opens := self_review_opens(v_event);
  v_now := org_now(v_org);
  if v_now < v_opens then
    raise exception 'A autoavaliação abre quando o jogo acabar.';
  end if;
  if v_now > v_opens + interval '12 hours' then
    raise exception 'A autoavaliação deste jogo fechou às %.', to_char(v_opens + interval '12 hours', 'HH24:MI" de "DD/MM');
  end if;

  select note into v_before from game_self_reviews
   where event_id = v_event.id and player_id = v_player.id;

  insert into game_self_reviews (org_id, event_id, player_id, feeling, best, improve, note)
  values (v_org, v_event.id, v_player.id, p_feeling, p_best, p_improve, left(v_note, 280))
  on conflict (event_id, player_id) do update
    set feeling    = excluded.feeling,
        best       = excluded.best,
        improve    = excluded.improve,
        note       = excluded.note,
        updated_at = now()
  returning * into v_row;

  -- A frase é uma mensagem ao treinador: avisa-o, só quando é nova ou mudou.
  if v_row.note is not null and v_row.note is distinct from v_before then
    for uid in select event_response_audience(v_event.team_id, v_event.org_id, 'treino') loop
      insert into notifications (type, title, body, data, target_user_id, org_id)
      values (
        'self_review_note',
        'Mensagem depois do jogo',
        v_player.name || ' (vs ' || coalesce(nullif(v_event.opponent, ''), 'adversário') || '): ' || v_row.note,
        jsonb_build_object('event_id', v_event.id, 'player_id', v_player.id),
        uid,
        v_event.org_id
      );
    end loop;
  end if;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.submit_self_review(uuid, integer, text, text, text) from public, anon;
grant execute on function public.submit_self_review(uuid, integer, text, text, text) to authenticated;
grant execute on function public.self_review_opens(events) to authenticated;
grant execute on function public.self_review_roster(events) to authenticated;
revoke all on function public.org_now(uuid) from public, anon;

-- ---------------------------------------------------------------------
-- 4. O aviso à atleta, quando a janela abre (pg_cron)
-- ---------------------------------------------------------------------
-- Corre com a chave de serviço, por isso escreve o org_id à mão. Só avisa
-- jogos cuja janela abriu nas últimas 3 horas: um jogo que passou antes de
-- isto existir (ou com o cron parado) não manda avisos fora de horas.
create or replace function public.send_self_review_prompts()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  ev      events%rowtype;
  v_opens timestamp;
  v_now   timestamp;
  v_total integer := 0;
  uid     uuid;
begin
  for ev in
    select e.* from events e
     where e.archived_at is null
       and e.type = 'jogo'
       and e.team_id is not null
       and e.date between (now() at time zone 'Europe/Lisbon')::date - 1
                      and (now() at time zone 'Europe/Lisbon')::date
       and not exists (select 1 from self_review_prompts sp where sp.event_id = e.id)
  loop
    v_opens := self_review_opens(ev);
    v_now := org_now(ev.org_id);
    continue when v_now < v_opens or v_now > v_opens + interval '3 hours';

    insert into self_review_prompts (event_id, org_id) values (ev.id, ev.org_id)
    on conflict do nothing;

    for uid in
      select p.user_id from players p
       where p.id = any(self_review_roster(ev))
         and p.user_id is not null
         and p.org_id = ev.org_id
    loop
      insert into notifications (type, title, body, data, target_user_id, org_id)
      values (
        'self_review',
        'Como correu o jogo?',
        'Conta ao treinador como te sentiste no jogo vs '
          || coalesce(nullif(ev.opponent, ''), 'adversário')
          || '. São quatro toques, até '
          || case when (v_opens + interval '12 hours')::date > v_now::date then 'amanhã às ' else 'às ' end
          || to_char(v_opens + interval '12 hours', 'HH24:MI') || '.',
        jsonb_build_object('event_id', ev.id),
        uid,
        ev.org_id
      );
      v_total := v_total + 1;
    end loop;
  end loop;
  return v_total;
end;
$$;

revoke all on function public.send_self_review_prompts() from public, anon, authenticated;

select cron.unschedule('self-review-prompts') where exists (
  select 1 from cron.job where jobname = 'self-review-prompts'
);
select cron.schedule(
  'self-review-prompts',
  '*/15 * * * *',
  'select public.send_self_review_prompts();'
);
