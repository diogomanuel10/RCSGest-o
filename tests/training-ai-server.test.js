import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validatePlan,
  validateAnimation,
  normalizeAnimation,
  scaleRoster,
  buildPlanMessage,
} from '../supabase/functions/_shared/training-ai.js';

const block = (over = {}) => ({
  name: 'Exercício',
  category: 'tecnica',
  duration_min: 22,
  intensity: 'media',
  objective: '',
  organization: '',
  reps: '',
  material: '',
  desenvolvimento: 'x',
  pontos_chave: [],
  progressao: '',
  simplificacao: '',
  limitadas: '',
  ...over,
});

test('validatePlan aceita 4 blocos que somam 88 para 90', () => {
  assert.deepEqual(validatePlan({ title: 't', blocks: [block(), block(), block(), block()] }, 90), []);
});

test('validatePlan recusa soma de 120 para 90 e fala da duração', () => {
  const errs = validatePlan({ title: 't', blocks: [block({ duration_min: 60 }), block({ duration_min: 60 })] }, 90);
  assert.ok(errs.some((e) => /90/.test(e)), errs.join('|'));
});

test('validatePlan recusa categoria desconhecida', () => {
  const errs = validatePlan({ title: 't', blocks: [block({ category: 'ginasio', duration_min: 45 }), block({ duration_min: 45 })] }, 90);
  assert.ok(errs.length > 0);
});

test('validatePlan recusa um só bloco', () => {
  assert.ok(validatePlan({ title: 't', blocks: [block({ duration_min: 90 })] }, 90).length > 0);
});

const anim = () => ({
  view: 'meio',
  pieces: [
    { id: 'a1', kind: 'atleta', side: 'nos', label: 'R1' },
    { id: 'b', kind: 'bola', side: 'nos', label: '' },
  ],
  steps: [
    { caption: 'Início', at: { a1: [2, 9], b: [4.5, -4] }, arrows: [] },
    { caption: 'Serviço', at: { b: [2, 8.6] }, arrows: [{ from: [4.5, -4], to: [2, 8.6], kind: 'bola' }] },
  ],
});

test('validateAnimation aceita uma animação válida', () => {
  assert.deepEqual(validateAnimation(anim()), []);
});

test('validateAnimation recusa x fora do campo', () => {
  const a = anim();
  a.steps[1].at.b = [12, 8];
  assert.ok(validateAnimation(a).length > 0);
});

test('validateAnimation recusa id inexistente num passo', () => {
  const a = anim();
  a.steps[1].at.zz = [2, 2];
  assert.ok(validateAnimation(a).length > 0);
});

test('validateAnimation recusa passo 0 sem uma peça', () => {
  const a = anim();
  delete a.steps[0].at.b;
  assert.ok(validateAnimation(a).length > 0);
});

test('validateAnimation recusa 17 peças', () => {
  const a = anim();
  a.pieces = Array.from({ length: 17 }, (_, i) => ({ id: `p${i}`, kind: 'cone', side: 'nos', label: '' }));
  a.steps = [{ caption: '', at: Object.fromEntries(a.pieces.map((p) => [p.id, [1, 5]])), arrows: [] }];
  assert.ok(validateAnimation(a).length > 0);
});

test('validateAnimation recusa 9 passos', () => {
  const a = anim();
  a.steps = [a.steps[0], ...Array.from({ length: 8 }, () => ({ caption: '', at: {}, arrows: [] }))];
  assert.ok(validateAnimation(a).length > 0);
});

test('normalizeAnimation converte listas em mapas e setas em from/to', () => {
  const n = normalizeAnimation({
    view: 'meio',
    pieces: [{ id: 'a', kind: 'atleta', side: 'nos', label: 'A' }],
    steps: [{ caption: 'c', at: [{ id: 'a', x: 1, y: 2 }], arrows: [{ from_x: 1, from_y: 2, to_x: 3, to_y: 4, kind: 'corrida' }] }],
  });
  assert.deepEqual(n.steps[0].at, { a: [1, 2] });
  assert.deepEqual(n.steps[0].arrows, [{ from: [1, 2], to: [3, 4], kind: 'corrida' }]);
});

const ROSTER = { Distribuidora: 2, Ponta: 4, Central: 4, Oposto: 2, 'Líbero': 2 };

test('scaleRoster soma o total pedido sem passar do original', () => {
  const s = scaleRoster(ROSTER, 10);
  assert.equal(Object.values(s).reduce((a, b) => a + b, 0), 10);
  for (const [k, v] of Object.entries(s)) assert.ok(v <= ROSTER[k]);
});

test('scaleRoster com zero devolve vazio', () => {
  assert.deepEqual(scaleRoster(ROSTER, 0), {});
});

test('buildPlanMessage diz as limitadas só em contagens', () => {
  const msg = buildPlanMessage(
    { escalao: 'Cadetes', gender: 'F', phaseType: 'competitiva', daysToGame: 2,
      positions: { Ponta: 4 }, availability: { limitado: 2, recuperacao: 1, indisponivel: 0 } },
    { intensity: 'media', focus: ['Receção'], duration_min: 90, athletes: 12, material: '' },
  );
  assert.match(msg, /2 limitad/);
  assert.match(msg, /Receção/);
  assert.match(msg, /90/);
});
