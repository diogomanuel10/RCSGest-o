// Treino criado pelo Claude: a lógica pura do lado do servidor.
//
// JavaScript simples, sem Deno nem Supabase: a Edge Function `generate-training`
// importa-o, e os testes (`npm test`, no Node) também. Aqui vivem os schemas da
// saída estruturada, o prompt, as mensagens e as validações — tudo o que decide
// se o que o Claude devolveu pode chegar ao treinador.
//
// PRIVACIDADE: as mensagens só leem contagens. Nenhum nome de atleta e nenhum
// texto da disponibilidade (`limitations`, escrito pela fisio) entra aqui.

export const CATEGORIES = ['aquecimento', 'tecnica', 'tatica', 'situacao', 'retorno', 'outro'];
export const INTENSITY_KEYS = ['maxima', 'alta', 'media', 'baixa'];
const INTENSITY_LABEL = { maxima: 'máxima', alta: 'alta', media: 'média', baixa: 'baixa' };
const PIECE_KINDS = ['atleta', 'bola', 'cone', 'treinador'];
const SIDES = ['nos', 'adv'];
const ARROW_KINDS = ['bola', 'corrida', 'passe'];

export const LIMITS = {
  maxPieces: 16,
  maxSteps: 8,
  x: [-2, 11],
  y: [-8, 14],
  durationTolerance: 0.15,
};

// --- Schemas (saída estruturada) ---------------------------------------------

const str = { type: 'string' };

export const BLOCK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'category', 'duration_min', 'intensity', 'objective', 'organization', 'reps',
    'material', 'desenvolvimento', 'pontos_chave', 'progressao', 'simplificacao', 'limitadas'],
  properties: {
    name: str,
    category: { type: 'string', enum: CATEGORIES },
    duration_min: { type: 'integer' },
    intensity: { type: 'string', enum: INTENSITY_KEYS },
    objective: str,
    organization: str,
    reps: str,
    material: str,
    desenvolvimento: str,
    pontos_chave: { type: 'array', items: str },
    progressao: str,
    simplificacao: str,
    limitadas: str,
  },
};

export const PLAN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'blocks'],
  properties: {
    title: str,
    blocks: { type: 'array', items: BLOCK_SCHEMA },
  },
};

// `at` é uma LISTA e não um mapa: a saída estrita não aceita chaves dinâmicas.
// `normalizeAnimation` converte para o formato guardado.
export const ANIMATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['view', 'pieces', 'steps'],
  properties: {
    view: { type: 'string', enum: ['meio', 'inteiro'] },
    pieces: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'kind', 'side', 'label'],
        properties: {
          id: str,
          kind: { type: 'string', enum: PIECE_KINDS },
          side: { type: 'string', enum: SIDES },
          label: str,
        },
      },
    },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['caption', 'at', 'arrows'],
        properties: {
          caption: str,
          at: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'x', 'y'],
              properties: { id: str, x: { type: 'number' }, y: { type: 'number' } },
            },
          },
          arrows: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['from_x', 'from_y', 'to_x', 'to_y', 'kind'],
              properties: {
                from_x: { type: 'number' }, from_y: { type: 'number' },
                to_x: { type: 'number' }, to_y: { type: 'number' },
                kind: { type: 'string', enum: ARROW_KINDS },
              },
            },
          },
        },
      },
    },
  },
};

export const SWAP_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['block'],
  properties: { block: BLOCK_SCHEMA },
};

// --- Prompt ------------------------------------------------------------------

export const SYSTEM_PROMPT = `És o treinador-adjunto de voleibol de um clube português. Preparas treinos para os treinadores do clube, que te dizem a intensidade e os aspetos a treinar. Escreves sempre em português europeu (de Portugal), com o vocabulário que um treinador português usa no pavilhão ("receção", "distribuição", "side-out", "bloco", "zona 4", "jogo reduzido").

O QUE O TREINADOR PRECISA DE TI
- Ideias e FORMATOS de exercício variados e concretos. Evita o genérico ("exercício de receção"): cada exercício tem uma organização que se monta no pavilhão em menos de um minuto, regras claras, e uma razão de ser ligada aos aspetos pedidos.
- Um treino coerente com a intensidade ESCOLHIDA pelo treinador. A intensidade é dele; tu constróis a curva de carga em conformidade:
  • máxima: pico longo de alta densidade (pouco tempo de pausa, muitos saltos e deslocamentos, situações de jogo com pressão), aquecimento completo, retorno à calma curto mas presente.
  • alta: um ou dois picos, trabalho com muitas repetições e situações de jogo.
  • média: volume moderado, foco técnico-tático, pausas para correção, saltos controlados.
  • baixa (ex.: véspera de jogo): curto e vivo, pouco volume de saltos, ativação, ritmo e confiança, sistemas e rotações, nada que canse.
- O treino tem sempre aquecimento no início e retorno à calma no fim. Os blocos do meio sobem e descem de intensidade de forma lógica (nunca o pico no aquecimento).
- A soma dos minutos dos blocos tem de bater com a duração pedida (±10%).
- Adapta tudo ao escalão (idades e nível) e ao NÚMERO de atletas que vêm. Se o número não dá para 6×6, usa formatos que funcionem (2×2, 3×3, 4×4, trios, filas com rotação). Usa as posições que existem no plantel.
- Respeita o material indicado. Se não for indicado, assume bolas (1 por cada 2 atletas), rede e cones; nada de material exótico.

CAMPOS DE CADA BLOCO
- name: nome curto e memorável do exercício.
- category: aquecimento | tecnica | tatica | situacao | retorno | outro.
- duration_min, intensity (maxima | alta | media | baixa — a intensidade DESTE bloco, que pode ser diferente da do treino).
- objective: o que este exercício treina, numa linha.
- organization: como se monta (grupos, onde fica cada um, quem serve/lança).
- reps: séries, tempo ou objetivo de pontuação (ex.: "3 × 4 min", "até 15 pontos").
- material: o que este bloco precisa.
- desenvolvimento: como decorre, passo a passo, em 2–5 frases.
- pontos_chave: 2–4 pontos de correção que o treinador deve dizer.
- progressao: como tornar mais difícil. simplificacao: como tornar mais fácil.
- limitadas: só quando o contexto disser que há atletas limitadas — uma variante de menor impacto (sem saltos, sem contacto, sem mergulhos) que o treinador aplica a quem sabe que precisa. Vazio caso contrário.

ANIMAÇÕES (quando pedidas)
Desenhas o exercício num campo de voleibol em METROS:
- x vai de 0 (lateral esquerda, vista do nosso lado) a 9 (lateral direita).
- A rede está em y = 3. O NOSSO campo vai de y = 3 (rede) a y = 12 (linha de fundo); a nossa linha de ataque é y = 6.
- O campo ADVERSÁRIO vai de y = 3 a y = -6 (fundo deles); a linha de ataque deles é y = 0.
- Zonas do nosso campo: 4 = (1.5, 4.5), 3 = (4.5, 4.5), 2 = (7.5, 4.5), 5 = (1.5, 10), 6 = (4.5, 10), 1 = (7.5, 10). O servidor nosso fica atrás do fundo, y ≈ 12.8.
- Podes sair do campo até 2 m para os lados (x de -2 a 11) e para lá dos fundos (y de -8 a 14) — por exemplo, um treinador a servir de fora.
- Peças: atleta (side "nos" para as nossas, "adv" para quem joga do outro lado), bola, cone, treinador. Rótulos curtos (1–3 caracteres: "D", "Z4", "R1", "L", "T").
- O primeiro passo dá a posição inicial de TODAS as peças. Cada passo seguinte só inclui as peças que se movem, com a nova posição. 2 a 6 passos; nunca mais de 8. No máximo 16 peças — se o exercício usar mais atletas, desenha um grupo/estação representativo.
- Cada passo tem uma legenda curta ("A distribuidora passa para a zona 4") e setas para o que acontece: "bola" (a trajetória da bola), "passe" (um toque curto entre atletas), "corrida" (o deslocamento de uma atleta).
- Respeita o voleibol: a bola só passa para o outro lado por cima da rede; as atletas não atravessam a rede; quem recebe está no seu campo.
- view: "meio" quando tudo acontece no nosso meio-campo; "inteiro" quando o adversário/servidor do outro lado conta.`;

const fmtPositions = (positions = {}) => {
  const parts = Object.entries(positions).filter(([, n]) => n > 0).map(([p, n]) => `${n} ${p}`);
  return parts.length ? parts.join(', ') : 'posições não indicadas';
};

function contextLines(ctx = {}) {
  const lines = [];
  lines.push(`Escalão: ${ctx.escalao || 'não indicado'}${ctx.gender ? ` (${ctx.gender === 'F' ? 'feminino' : ctx.gender === 'M' ? 'masculino' : 'misto'})` : ''}.`);
  if (ctx.phaseType) lines.push(`Fase da época: ${ctx.phaseType.replace('_', ' ')}.`);
  if (ctx.daysToGame != null) lines.push(`Próximo jogo daqui a ${ctx.daysToGame} dia(s).`);
  lines.push(`Posições das atletas que vêm: ${fmtPositions(ctx.positions)}.`);
  const a = ctx.availability || {};
  const lim = [];
  if (Number(a.limitado) > 0) lim.push(`${Number(a.limitado)} limitada(s)`);
  if (Number(a.recuperacao) > 0) lim.push(`${Number(a.recuperacao)} em recuperação`);
  if (Number(a.indisponivel) > 0) lim.push(`${Number(a.indisponivel)} indisponível(eis) mas presente(s)`);
  lines.push(lim.length
    ? `Disponibilidade: ${lim.join(', ')} — inclui em cada bloco a variante "limitadas".`
    : 'Disponibilidade: todas aptas — deixa "limitadas" vazio.');
  return lines.join('\n');
}

function blockSummary(b, i) {
  return `${i + 1}. [${b.category}, ${b.duration_min} min, ${INTENSITY_LABEL[b.intensity] || b.intensity}] ${b.name} — ${b.objective || ''}`;
}

export function buildPlanMessage(ctx, input) {
  return [
    'Prepara um treino.',
    contextLines(ctx),
    `Intensidade escolhida pelo treinador: ${INTENSITY_LABEL[input.intensity] || input.intensity}.`,
    `Aspetos a treinar: ${(input.focus || []).join(', ')}.`,
    `Duração: ${input.duration_min} minutos.`,
    `Atletas: ${input.athletes}.`,
    `Material: ${input.material ? input.material : 'não indicado'}.`,
    'Devolve o título do treino e os blocos, por ordem.',
  ].join('\n');
}

export function buildAnimateMessage(ctx, block) {
  return [
    'Desenha a animação deste exercício.',
    contextLines(ctx),
    `Exercício: ${block.name} (${block.category}).`,
    `Organização: ${block.organization || '-'}`,
    `Desenvolvimento: ${block.desenvolvimento || '-'}`,
  ].join('\n');
}

export function buildSwapMessage(ctx, blocks, index, reason) {
  const b = blocks[index];
  return [
    'O treinador quer trocar um exercício deste treino.',
    contextLines(ctx),
    'Treino atual:',
    blocks.map(blockSummary).join('\n'),
    `Exercício a trocar: ${index + 1}. ${b.name}.`,
    `Porquê: ${reason}`,
    `Devolve UM exercício novo para o mesmo lugar, com cerca de ${b.duration_min} minutos e diferente dos outros do treino. Mantém a intensidade ${INTENSITY_LABEL[b.intensity] || b.intensity}, a não ser que o motivo seja sobre a intensidade.`,
  ].join('\n');
}

// --- Validação ---------------------------------------------------------------

export function validateBlock(b) {
  const errs = [];
  if (!b || typeof b !== 'object') return ['bloco em falta'];
  if (!String(b.name || '').trim()) errs.push('bloco sem nome');
  if (!CATEGORIES.includes(b.category)) errs.push(`categoria inválida "${b.category}"`);
  if (!INTENSITY_KEYS.includes(b.intensity)) errs.push(`intensidade inválida "${b.intensity}"`);
  if (!Number.isInteger(b.duration_min) || b.duration_min <= 0) errs.push(`duração inválida em "${b.name}"`);
  return errs;
}

export function validatePlan(plan, durationMin) {
  const blocks = plan?.blocks;
  if (!Array.isArray(blocks) || blocks.length < 2) return ['o treino tem de ter pelo menos 2 blocos'];
  const errs = blocks.flatMap(validateBlock);
  const total = blocks.reduce((s, b) => s + (Number(b.duration_min) || 0), 0);
  if (Math.abs(total - durationMin) > durationMin * LIMITS.durationTolerance) {
    errs.push(`os blocos somam ${total} minutos e o treino tem ${durationMin}`);
  }
  return errs;
}

export function normalizeAnimation(raw) {
  return {
    view: raw?.view === 'inteiro' ? 'inteiro' : 'meio',
    pieces: (raw?.pieces || []).map((p) => ({ id: p.id, kind: p.kind, side: p.side, label: p.label || '' })),
    steps: (raw?.steps || []).map((s) => ({
      caption: s.caption || '',
      at: Object.fromEntries((s.at || []).map((a) => [a.id, [a.x, a.y]])),
      arrows: (s.arrows || []).map((a) => ({ from: [a.from_x, a.from_y], to: [a.to_x, a.to_y], kind: a.kind })),
    })),
  };
}

const inBounds = ([x, y]) =>
  Number.isFinite(x) && Number.isFinite(y) &&
  x >= LIMITS.x[0] && x <= LIMITS.x[1] && y >= LIMITS.y[0] && y <= LIMITS.y[1];

export function validateAnimation(anim) {
  const errs = [];
  const pieces = anim?.pieces || [];
  const steps = anim?.steps || [];
  if (!pieces.length) errs.push('sem peças');
  if (pieces.length > LIMITS.maxPieces) errs.push(`${pieces.length} peças (máximo ${LIMITS.maxPieces})`);
  if (!steps.length) errs.push('sem passos');
  if (steps.length > LIMITS.maxSteps) errs.push(`${steps.length} passos (máximo ${LIMITS.maxSteps})`);
  const ids = new Set(pieces.map((p) => p.id));
  if (ids.size !== pieces.length) errs.push('ids de peças repetidos');
  for (const p of pieces) {
    if (!PIECE_KINDS.includes(p.kind)) errs.push(`tipo de peça inválido "${p.kind}"`);
  }
  steps.forEach((s, i) => {
    for (const [id, pt] of Object.entries(s.at || {})) {
      if (!ids.has(id)) errs.push(`passo ${i + 1}: peça "${id}" não existe`);
      if (!inBounds(pt)) errs.push(`passo ${i + 1}: "${id}" fora do campo (${pt})`);
    }
    for (const a of s.arrows || []) {
      if (!inBounds(a.from) || !inBounds(a.to)) errs.push(`passo ${i + 1}: seta fora do campo`);
      if (!ARROW_KINDS.includes(a.kind)) errs.push(`passo ${i + 1}: seta inválida "${a.kind}"`);
    }
  });
  if (steps[0]) {
    const first = steps[0].at || {};
    const missing = pieces.filter((p) => !(p.id in first)).map((p) => p.id);
    if (missing.length) errs.push(`o passo 1 não tem a posição de: ${missing.join(', ')}`);
  }
  return errs;
}

// --- Plantel -----------------------------------------------------------------

// Escala a contagem por posição para o total que o treinador indicou (maior
// resto). Nunca põe numa posição mais atletas do que as que lá estão.
export function scaleRoster(positions, total) {
  const entries = Object.entries(positions || {}).filter(([, n]) => n > 0);
  const sum = entries.reduce((s, [, n]) => s + n, 0);
  const target = Math.min(Math.max(0, Math.floor(total)), sum);
  if (!target || !sum) return {};
  const raw = entries.map(([p, n]) => ({ p, n, q: (n * target) / sum }));
  const out = Object.fromEntries(raw.map(({ p, q }) => [p, Math.floor(q)]));
  let left = target - Object.values(out).reduce((s, n) => s + n, 0);
  raw
    .sort((a, b) => (b.q - Math.floor(b.q)) - (a.q - Math.floor(a.q)))
    .forEach(({ p, n }) => {
      if (left > 0 && out[p] < n) { out[p] += 1; left -= 1; }
    });
  return Object.fromEntries(Object.entries(out).filter(([, n]) => n > 0));
}

// --- Troca -------------------------------------------------------------------

// O exercício novo ocupa o lugar do antigo: a duração tem de ficar perto, senão
// o treino deixa de somar o tempo que tem sem ninguém dar por isso.
export function validateSwap(block, oldDuration) {
  const errs = validateBlock(block);
  if (errs.length) return errs;
  const tolerance = Math.max(3, Math.round(oldDuration * 0.3));
  if (Number.isInteger(oldDuration) && Math.abs(block.duration_min - oldDuration) > tolerance) {
    errs.push(`o exercício novo tem ${block.duration_min} minutos e o lugar tem ${oldDuration}`);
  }
  return errs;
}

// --- Resposta do Claude --------------------------------------------------------
//
// Com os fallbacks do servidor, uma recusa a MEIO da resposta deixa o texto
// parcial do primeiro modelo, um bloco `fallback` e a seguir a resposta inteira
// do segundo. O que conta é o que vem depois do último `fallback`.

const lastFallback = (content) => {
  let at = -1;
  (content || []).forEach((b, i) => { if (b?.type === 'fallback') at = i; });
  return at;
};

export function finalText(content) {
  const blocks = (content || []).slice(lastFallback(content) + 1).filter((b) => b?.type === 'text');
  return blocks.length ? blocks[blocks.length - 1].text || '' : '';
}

// Para devolver a resposta ao Claude numa nova tentativa: o raciocínio de antes
// do último `fallback` é de outro modelo e não pode voltar.
export function retryContent(content) {
  const cut = lastFallback(content);
  return (content || []).filter((b, i) =>
    i > cut || (b?.type !== 'thinking' && b?.type !== 'redacted_thinking'));
}

const inputOf = (u) => (u?.input_tokens || 0) + (u?.cache_read_input_tokens || 0) + (u?.cache_creation_input_tokens || 0);

// Tokens de uma resposta. Com fallback, `iterations` traz cada tentativa — o
// topo só conta a última.
export function usageOf(usage) {
  const parts = Array.isArray(usage?.iterations) && usage.iterations.length ? usage.iterations : [usage];
  return {
    input: parts.reduce((s, u) => s + inputOf(u), 0),
    output: parts.reduce((s, u) => s + (u?.output_tokens || 0), 0),
  };
}

// Uma segunda chamada só se ainda couber no tempo do pedido: a Edge Function
// tem um limite, e uma tentativa cortada a meio é paga e não chega a ninguém.
export const RETRY_DEADLINE_MS = 70_000;
export function canRetry(startedAt, now) {
  return now - startedAt < RETRY_DEADLINE_MS;
}
