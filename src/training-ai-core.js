// Treino criado pelo Claude: a lógica pura do lado da app.
//
// Sem imports da app (nem `store.js`, nem `supabase`), de propósito: é isto que
// os testes (`npm test`) exercitam sem browser nem base de dados, e é o que a
// vista, a apresentação e o store partilham. Ver
// docs/superpowers/specs/2026-12-04-treino-ia-design.md.

// --- Intensidade -------------------------------------------------------------

export const INTENSITIES = [
  { key: 'maxima', label: 'Máxima', level: 4 },
  { key: 'alta',   label: 'Alta',   level: 3 },
  { key: 'media',  label: 'Média',  level: 2 },
  { key: 'baixa',  label: 'Baixa',  level: 1 },
];
export const INTENSITY_LABEL = Object.fromEntries(INTENSITIES.map((i) => [i.key, i.label]));
export const INTENSITY_LEVEL = Object.fromEntries(INTENSITIES.map((i) => [i.key, i.level]));

// Aspetos a treinar de um toque (o treinador pode escrever outros).
export const FOCUS_OPTIONS = [
  'Receção', 'Serviço', 'Passe', 'Ataque', 'Bloco', 'Defesa',
  'Side-out', 'Transição', 'Contra-ataque', 'Cobertura', 'Jogo reduzido',
];

// Motivos de troca de um toque. O porquê é obrigatório: é ele que faz a troca
// acertar à primeira.
export const SWAP_REASONS = [
  'Faltam bolas/material',
  'Muito longo',
  'Muito complexo',
  'Pouco intenso',
  'Demasiado intenso',
  'Já fizemos esta semana',
  'Não serve para o número de atletas',
];

const RESTING_PHASES = ['paragem', 'transicao', 'off_season'];

function daysBetween(from, to) {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86400000);
}

const joinLabels = (keys) => keys.map((k) => INTENSITY_LABEL[k].toLowerCase()).join(' a ');

// O CONSELHO da intensidade, a partir do calendário e da fase. Não decide nada:
// é o treinador que escolhe — nenhum botão vem pré-escolhido.
export function intensityAdvice({ date, nextGame = null, phaseType = null }) {
  if (RESTING_PHASES.includes(phaseType)) {
    const keys = ['baixa', 'media'];
    return { keys, text: `A equipa está numa fase de pausa — costuma ser dia de ${joinLabels(keys)}.` };
  }
  const days = nextGame?.date ? daysBetween(date, nextGame.date) : null;
  const vs = nextGame?.opponent ? ` com o ${nextGame.opponent}` : '';
  if (days != null && days >= 0 && days <= 4) {
    let keys;
    if (days <= 1) keys = ['baixa'];
    else if (days === 2) keys = ['media'];
    else keys = ['alta', 'maxima'];
    const when = days === 0 ? 'Jogo hoje' : days === 1 ? `Jogo amanhã${vs}` : `Jogo${vs} daqui a ${days} dias`;
    return { keys, text: `${when} — costuma ser dia de ${joinLabels(keys)}.` };
  }
  const keys = ['alta'];
  if (phaseType === 'pre_epoca') {
    return { keys, text: 'Pré-época e sem jogo à vista — costuma ser dia de alta.' };
  }
  return { keys, text: 'Sem jogo nos próximos dias — costuma ser dia de alta.' };
}

// --- Texto de um exercício ---------------------------------------------------
//
// Desenvolvimento, pontos-chave, variantes… ficam TODOS em `description`, com
// títulos fixos: assim o texto continua editável no formulário do bloco e
// viaja com o "Copiar de outro treino" e a biblioteca sem colunas novas. A
// apresentação lê as secções pelos títulos.

export const DESCRIPTION_SECTIONS = [
  'Desenvolvimento', 'Pontos-chave', 'Progressão', 'Simplificação', 'Se houver limitadas',
];

export function composeDescription({ desenvolvimento = '', pontos_chave = [], progressao = '', simplificacao = '', limitadas = '' }) {
  const points = (pontos_chave || []).map((p) => String(p).trim()).filter(Boolean).map((p) => `• ${p}`).join('\n');
  const values = [desenvolvimento, points, progressao, simplificacao, limitadas].map((v) => String(v || '').trim());
  return DESCRIPTION_SECTIONS
    .map((title, i) => (values[i] ? `${title}:\n${values[i]}` : ''))
    .filter(Boolean)
    .join('\n\n');
}

// Um título só conta no início de uma linha e sozinho nela ("Título:"). Texto
// escrito à mão sem títulos é todo "Desenvolvimento" — nunca se perde.
export function parseDescription(text) {
  const src = String(text || '').trim();
  if (!src) return {};
  const lines = src.split('\n');
  const out = {};
  let current = null;
  let buffer = [];
  const flush = () => {
    if (current) out[current] = buffer.join('\n').trim();
  };
  for (const line of lines) {
    const m = line.trim().match(/^(.+):$/);
    if (m && DESCRIPTION_SECTIONS.includes(m[1])) {
      flush();
      current = m[1];
      buffer = [];
    } else {
      if (!current) {
        current = 'Desenvolvimento';
      }
      buffer.push(line);
    }
  }
  flush();
  return out;
}

const stripBullets = (s) => String(s || '')
  .split('\n').map((l) => l.replace(/^\s*•\s?/, '').trim()).filter(Boolean);

// --- Animação ----------------------------------------------------------------

// Posições de cada peça no passo `stepIndex`: o passo 0 dá todas, os seguintes
// só as que se movem — quem não se move fica onde estava.
export function positionsAt(animation, stepIndex) {
  const pos = {};
  const steps = animation?.steps || [];
  for (let i = 0; i <= Math.min(stepIndex, steps.length - 1); i++) {
    Object.assign(pos, steps[i].at || {});
  }
  return pos;
}

// Janela do campo a desenhar: o meio-campo nosso (ou o campo todo) e tudo o
// que a animação usar, com margem. A rede está sempre dentro.
export function animationViewBox(animation) {
  const margin = 1.2;
  let x0 = 0, x1 = 9;
  let y0 = animation?.view === 'inteiro' ? -6 : 3;
  let y1 = 12;
  const take = ([x, y]) => {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  };
  for (const step of animation?.steps || []) {
    Object.values(step.at || {}).forEach(take);
    (step.arrows || []).forEach((a) => { take(a.from); take(a.to); });
  }
  x0 -= margin; y0 -= margin; x1 += margin; y1 += margin;
  const r = (n) => Math.round(n * 100) / 100;
  return `${r(x0)} ${r(y0)} ${r(x1 - x0)} ${r(y1 - y0)}`;
}

// --- Gravação ----------------------------------------------------------------

// A ORDEM de substituir os blocos de um plano: os novos entram primeiro e só
// depois saem os antigos. Ao contrário, uma falha a meio deixava o treinador
// sem treino nenhum — assim, no pior caso, fica com os dois.
export function planReplaceOps(oldIds, newRows) {
  const ops = [{ op: 'insert', rows: newRows }];
  if (oldIds?.length) ops.push({ op: 'delete', ids: oldIds });
  return ops;
}

// --- Formulário e troca ------------------------------------------------------

const minutesOf = (t) => {
  const m = String(t || '').match(/^(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

// O que o formulário "Criar com o Claude" traz já preenchido. A intensidade e
// os aspetos NÃO: são a decisão do treinador. As atletas são o plantel menos
// quem avisou que não vem; a duração sai do evento, se ele tiver hora de fim.
export function defaultFormValues(event, plan, { rosterCount = 0, notComingCount = 0 } = {}) {
  const start = minutesOf(event?.time);
  const end = minutesOf(event?.end_time);
  return {
    intensity: null,
    focus: [],
    duration_min: start != null && end != null && end > start ? end - start : null,
    athletes: Math.max(0, rosterCount - notComingCount),
    material: plan?.material || '',
  };
}

const CATEGORY_KEYS = ['aquecimento', 'tecnica', 'tatica', 'situacao', 'retorno', 'outro'];

// Um bloco do plano -> o formato que o servidor valida (para pedir a animação
// ou a troca). Um bloco escrito à mão pode não ter intensidade nem duração:
// leva valores neutros, em vez de o pedido ser recusado por falta deles.
export function itemToBlock(item) {
  const d = parseDescription(item?.description);
  return {
    name: String(item?.name || '').trim() || 'Exercício',
    category: CATEGORY_KEYS.includes(item?.category) ? item.category : 'outro',
    duration_min: Number.isInteger(item?.duration_min) && item.duration_min > 0 ? item.duration_min : 10,
    intensity: INTENSITY_LABEL[item?.intensity] ? item.intensity : 'media',
    objective: item?.objective || '',
    organization: item?.organization || '',
    reps: item?.reps || '',
    material: item?.material || '',
    desenvolvimento: d.Desenvolvimento || '',
    pontos_chave: stripBullets(d['Pontos-chave']),
    progressao: d['Progressão'] || '',
    simplificacao: d['Simplificação'] || '',
    limitadas: d['Se houver limitadas'] || '',
  };
}

// O que a animação de um bloco desenha. Se mudar entre o pedido e a resposta
// (o bloco foi trocado ou editado), a animação que chega é do exercício antigo
// e não se grava.
export function animationKey(item) {
  return JSON.stringify([item?.name || '', item?.organization || '', item?.description || '']);
}

// A animação vem da base de dados, onde qualquer treinador a pode escrever à
// mão: antes de ir para o SVG, os números passam a números e os tipos aos que
// existem. Um texto num sítio de coordenada era HTML dentro do campo.
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const pt = (p) => [num(Array.isArray(p) ? p[0] : 0), num(Array.isArray(p) ? p[1] : 0)];
const ARROWS = ['bola', 'corrida', 'passe'];
const KINDS = ['atleta', 'bola', 'cone', 'treinador'];

export function cleanAnimation(anim) {
  const pieces = Array.isArray(anim?.pieces) ? anim.pieces : [];
  const steps = Array.isArray(anim?.steps) ? anim.steps : [];
  return {
    view: anim?.view === 'inteiro' ? 'inteiro' : 'meio',
    pieces: pieces.filter((p) => p && typeof p === 'object').map((p) => ({
      id: String(p.id ?? ''),
      kind: KINDS.find((k) => String(p.kind || '').startsWith(k)) || 'atleta',
      side: p.side === 'adv' ? 'adv' : 'nos',
      label: String(p.label ?? ''),
    })),
    steps: steps.filter((s) => s && typeof s === 'object').map((s) => ({
      caption: String(s.caption ?? ''),
      at: Object.fromEntries(Object.entries(s.at && typeof s.at === 'object' ? s.at : {}).map(([id, p]) => [id, pt(p)])),
      arrows: (Array.isArray(s.arrows) ? s.arrows : []).map((a) => ({
        from: pt(a?.from), to: pt(a?.to), kind: ARROWS.includes(a?.kind) ? a.kind : 'corrida',
      })),
    })),
  };
}
