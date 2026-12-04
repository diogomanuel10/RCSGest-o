// Edge Function: generate-training
//
// O treino criado pelo Claude (ver
// docs/superpowers/specs/2026-12-04-treino-ia-design.md). Três ações:
//   plan    — o treino em blocos, sem animações;
//   animate — a animação de UM bloco (a app pede-as em paralelo);
//   swap    — UM bloco novo para o lugar de outro, com o motivo do treinador.
//
//   supabase functions deploy generate-training
//   supabase secrets set ANTHROPIC_API_KEY=...
//
// A função NÃO escreve no plano: devolve JSON e é a app que grava, pelos
// caminhos de sempre — o RLS de `training_plan_items` continua a decidir.
// Lê com o JWT de quem chama (o RLS vale) e só usa a chave de serviço para o
// registo em `ai_generations`.
//
// PRIVACIDADE: o contexto que vai para a Anthropic são contagens (posições,
// estados de disponibilidade). Nunca nomes, nunca `limitations` (texto livre
// da fisio, onde cabe um diagnóstico).

import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk@^1.16.0';
import {
  SYSTEM_PROMPT,
  PLAN_SCHEMA,
  ANIMATION_SCHEMA,
  SWAP_SCHEMA,
  INTENSITY_KEYS,
  buildPlanMessage,
  buildAnimateMessage,
  buildSwapMessage,
  validatePlan,
  validateBlock,
  normalizeAnimation,
  validateAnimation,
  scaleRoster,
  validateSwap,
  finalText,
  retryContent,
  usageOf,
  canRetry,
} from '../_shared/training-ai.js';

const MODEL = 'claude-opus-5-5';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const anthropic = new Anthropic({ apiKey: Deno.env.get('ANTHROPIC_API_KEY') });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

// --- Quem pode ---------------------------------------------------------------

interface Access { userId: string; orgId: string; event: any; team: any }

async function checkAccess(db: SupabaseClient, userId: string, eventId: string): Promise<Access> {
  const deny = () => new HttpError(403, 'Sem acesso ao treino com o Claude.');
  const { data: profile } = await db.from('profiles').select('role, org_id').eq('id', userId).maybeSingle();
  if (!profile?.org_id || !['coordenador', 'treinador'].includes(profile.role)) throw deny();

  const { data: org } = await db.from('organizations')
    .select('status, trial_ends_at, ai_training_enabled').eq('id', profile.org_id).maybeSingle();
  if (!org?.ai_training_enabled) throw deny();
  const trialOk = org.status === 'trial' && (!org.trial_ends_at || new Date(org.trial_ends_at) > new Date());
  if (org.status !== 'ativa' && !trialOk) throw deny();

  const { data: settings } = await db.from('settings').select('sport').limit(1).maybeSingle();
  if ((settings?.sport || 'voleibol') !== 'voleibol') {
    throw new HttpError(403, 'O treino com o Claude só existe para voleibol.');
  }

  const { data: event } = await db.from('events')
    .select('id, type, date, time, end_time, team_id').eq('id', eventId).maybeSingle();
  if (!event?.team_id) throw new HttpError(400, 'O treino tem de ser de uma equipa.');

  if (profile.role === 'treinador') {
    const { data: mine } = await db.from('team_coaches')
      .select('team_id, coaches!inner(user_id)')
      .eq('team_id', event.team_id).eq('coaches.user_id', userId).limit(1);
    if (!mine?.length) throw deny();
  }

  const { data: team } = await db.from('teams').select('id, escalao, gender').eq('id', event.team_id).maybeSingle();
  return { userId, orgId: profile.org_id, event, team };
}

// --- Contexto do clube (só contagens) ----------------------------------------

async function buildContext(db: SupabaseClient, { event, team }: Access, athletesTotal: number | null) {
  const [{ data: nextGame }, { data: phase }, { data: players }, { data: notComing }] = await Promise.all([
    db.from('events').select('date').eq('team_id', event.team_id).eq('type', 'jogo')
      .is('archived_at', null).gte('date', event.date).neq('id', event.id)
      .order('date', { ascending: true }).limit(1).maybeSingle(),
    db.from('training_phases').select('type').eq('team_id', event.team_id)
      .lte('start_date', event.date).gte('end_date', event.date).limit(1).maybeSingle(),
    db.from('players').select('id, position').eq('team_id', event.team_id).is('archived_at', null),
    db.from('event_responses').select('player_id').eq('event_id', event.id).eq('response', 'nao_vou'),
  ]);

  const away = new Set((notComing || []).map((r: any) => r.player_id));
  const coming = (players || []).filter((p: any) => !away.has(p.id));
  const positions: Record<string, number> = {};
  for (const p of coming) {
    const key = (p.position || '').trim() || 'Sem posição';
    positions[key] = (positions[key] || 0) + 1;
  }

  const availability = { limitado: 0, recuperacao: 0, indisponivel: 0 };
  if (coming.length) {
    const { data: avail } = await db.from('athlete_availability')
      .select('status').in('player_id', coming.map((p: any) => p.id));
    for (const a of avail || []) {
      if (a.status in availability) (availability as any)[a.status] += 1;
    }
  }

  return {
    escalao: team?.escalao || null,
    gender: team?.gender || null,
    phaseType: phase?.type || null,
    daysToGame: nextGame?.date ? daysBetween(event.date, nextGame.date) : null,
    positions: athletesTotal != null ? scaleRoster(positions, athletesTotal) : positions,
    availability,
  };
}

// --- Entrada -----------------------------------------------------------------

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v: unknown) => (Number.isInteger(v) ? (v as number) : NaN);

function checkBlock(b: any) {
  const errs = validateBlock(b);
  if (errs.length) throw new HttpError(400, 'Exercício inválido.');
}

// --- Claude ------------------------------------------------------------------

interface Usage { input: number; output: number }

async function askClaude(content: string, schema: object, effort: 'low' | 'medium', usage: Usage,
                         validate: (out: any) => string[]) {
  const messages: any[] = [{ role: 'user', content }];
  const startedAt = Date.now();
  for (let attempt = 0; attempt < 2; attempt++) {
    const params: any = {
      model: MODEL,
      max_tokens: 32000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort, format: { type: 'json_schema', schema } },
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      messages,
    };
    const msg: any = await anthropic.beta.messages.stream(params).finalMessage();
    const spent = usageOf(msg.usage);
    usage.input += spent.input;
    usage.output += spent.output;

    if (msg.stop_reason === 'refusal') {
      throw new HttpError(422, 'O Claude recusou este pedido. Muda os aspetos a treinar e tenta de novo.');
    }
    let out: any = null;
    let errs: string[];
    try {
      out = JSON.parse(finalText(msg.content));
      errs = validate(out);
    } catch {
      errs = ['a resposta não era JSON válido'];
    }
    if (!errs.length) return out;
    // A segunda tentativa só se ainda couber no tempo do pedido.
    if (attempt > 0 || !canRetry(startedAt, Date.now())) break;
    messages.push({ role: 'assistant', content: retryContent(msg.content) });
    messages.push({ role: 'user', content: `A resposta tinha estes problemas: ${errs.join('; ')}. Devolve-a corrigida.` });
  }
  throw new HttpError(502, 'O Claude não conseguiu preparar o treino. Tenta de novo.');
}

async function logGeneration(row: Record<string, unknown>) {
  try {
    await admin.from('ai_generations').insert(row);
  } catch (_) {
    // O registo é desejável, nunca o que faz falhar o pedido.
  }
}

// --- Pedido ------------------------------------------------------------------

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Método não permitido.' });

  const auth = req.headers.get('Authorization') || '';
  const db = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });
  const usage: Usage = { input: 0, output: 0 };
  let access: Access | null = null;
  let action = '';

  try {
    const { data: userData } = await db.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
    if (!userData?.user) throw new HttpError(401, 'Sessão expirada. Entra outra vez.');

    const body = await req.json().catch(() => ({}));
    action = body.action;
    if (!['plan', 'animate', 'swap'].includes(action)) throw new HttpError(400, 'Ação desconhecida.');
    access = await checkAccess(db, userData.user.id, text(body.event_id, 64));

    let result: unknown;
    if (action === 'plan') {
      const input = {
        intensity: body.intensity,
        focus: Array.isArray(body.focus) ? body.focus.map((f: unknown) => text(f, 80)).filter(Boolean).slice(0, 10) : [],
        duration_min: int(body.duration_min),
        athletes: int(body.athletes),
        material: text(body.material, 300),
      };
      if (!INTENSITY_KEYS.includes(input.intensity)) throw new HttpError(400, 'Escolhe a intensidade.');
      if (!input.focus.length) throw new HttpError(400, 'Escolhe pelo menos um aspeto a treinar.');
      if (!(input.duration_min >= 20 && input.duration_min <= 240)) throw new HttpError(400, 'A duração tem de estar entre 20 e 240 minutos.');
      if (!(input.athletes >= 2 && input.athletes <= 40)) throw new HttpError(400, 'O número de atletas tem de estar entre 2 e 40.');
      const ctx = await buildContext(db, access, input.athletes);
      result = await askClaude(buildPlanMessage(ctx, input), PLAN_SCHEMA, 'medium', usage,
        (out) => validatePlan(out, input.duration_min));
    } else if (action === 'animate') {
      checkBlock(body.block);
      const ctx = await buildContext(db, access, null);
      let animation: unknown = null;
      await askClaude(buildAnimateMessage(ctx, body.block), ANIMATION_SCHEMA, 'low', usage, (out) => {
        animation = normalizeAnimation(out);
        return validateAnimation(animation);
      });
      result = { animation };
    } else {
      const blocks = Array.isArray(body.blocks) ? body.blocks : [];
      const index = int(body.index);
      const reason = text(body.reason, 300);
      if (!blocks.length || blocks.length > 20) throw new HttpError(400, 'Treino inválido.');
      blocks.forEach(checkBlock);
      if (!(index >= 0 && index < blocks.length)) throw new HttpError(400, 'Exercício inválido.');
      if (!reason) throw new HttpError(400, 'Diz porque queres trocar.');
      const ctx = await buildContext(db, access, null);
      result = await askClaude(buildSwapMessage(ctx, blocks, index, reason), SWAP_SCHEMA, 'medium', usage,
        (out) => validateSwap(out?.block, blocks[index].duration_min));
    }

    await logGeneration({
      org_id: access.orgId, user_id: access.userId, event_id: access.event.id, action,
      model: MODEL, input_tokens: usage.input, output_tokens: usage.output, ok: true,
    });
    return json(200, result);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 502;
    const message = err instanceof HttpError ? err.message : 'O Claude não conseguiu preparar o treino. Tenta de novo.';
    if (!(err instanceof HttpError)) console.error('generate-training', err);
    if (access && ['plan', 'animate', 'swap'].includes(action)) {
      await logGeneration({
        org_id: access.orgId, user_id: access.userId, event_id: access.event.id, action,
        model: MODEL, input_tokens: usage.input, output_tokens: usage.output, ok: false,
        error: String((err as Error)?.message || err).slice(0, 500),
      });
    }
    return json(status, { error: message });
  }
});
