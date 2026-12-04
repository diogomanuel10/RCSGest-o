import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INTENSITIES,
  intensityAdvice,
  composeDescription,
  parseDescription,
  positionsAt,
  animationViewBox,
} from '../src/training-ai-core.js';

const game = (date, opponent = null) => ({ date, opponent });

test('INTENSITIES tem as quatro chaves por ordem', () => {
  assert.deepEqual(INTENSITIES.map((i) => i.key), ['maxima', 'alta', 'media', 'baixa']);
});

test('intensityAdvice: véspera de jogo aconselha baixa', () => {
  assert.deepEqual(intensityAdvice({ date: '2026-12-04', nextGame: game('2026-12-05'), phaseType: null }).keys, ['baixa']);
});

test('intensityAdvice: 2 dias antes aconselha média e diz o adversário', () => {
  const a = intensityAdvice({ date: '2026-12-04', nextGame: game('2026-12-06', 'Castêlo'), phaseType: 'competitiva' });
  assert.deepEqual(a.keys, ['media']);
  assert.match(a.text, /Castêlo/);
  assert.match(a.text, /média/);
});

test('intensityAdvice: 3 e 4 dias antes aconselham alta a máxima', () => {
  assert.deepEqual(intensityAdvice({ date: '2026-12-04', nextGame: game('2026-12-07'), phaseType: null }).keys, ['alta', 'maxima']);
  assert.deepEqual(intensityAdvice({ date: '2026-12-04', nextGame: game('2026-12-08'), phaseType: null }).keys, ['alta', 'maxima']);
});

test('intensityAdvice: sem jogo à vista aconselha alta', () => {
  assert.deepEqual(intensityAdvice({ date: '2026-12-04', nextGame: null, phaseType: null }).keys, ['alta']);
});

test('intensityAdvice: fase de paragem manda baixa a média mesmo com jogo a 3 dias', () => {
  assert.deepEqual(intensityAdvice({ date: '2026-12-04', nextGame: game('2026-12-07'), phaseType: 'paragem' }).keys, ['baixa', 'media']);
});

test('intensityAdvice: pré-época sem jogo aconselha alta', () => {
  assert.deepEqual(intensityAdvice({ date: '2026-12-04', nextGame: null, phaseType: 'pre_epoca' }).keys, ['alta']);
});

const SECTIONS = {
  desenvolvimento: 'Dois grupos em receção.',
  pontos_chave: ['Plataforma estável', 'Ler o servidor'],
  progressao: 'Serviço em suspensão.',
  simplificacao: '',
  limitadas: 'Receção sem deslocamento.',
};

test('composeDescription → parseDescription devolve as secções', () => {
  const text = composeDescription(SECTIONS);
  const parsed = parseDescription(text);
  assert.equal(parsed['Desenvolvimento'], 'Dois grupos em receção.');
  assert.equal(parsed['Pontos-chave'], '• Plataforma estável\n• Ler o servidor');
  assert.equal(parsed['Progressão'], 'Serviço em suspensão.');
  assert.equal(parsed['Se houver limitadas'], 'Receção sem deslocamento.');
});

test('composeDescription não escreve secções vazias', () => {
  assert.doesNotMatch(composeDescription(SECTIONS), /Simplificação/);
});

test('parseDescription de texto livre devolve tudo como Desenvolvimento', () => {
  assert.deepEqual(parseDescription('Fazer em pares.'), { Desenvolvimento: 'Fazer em pares.' });
});

const ANIM = {
  view: 'meio',
  pieces: [
    { id: 'a1', kind: 'atleta', side: 'nos', label: 'R1' },
    { id: 'b', kind: 'bola' },
  ],
  steps: [
    { caption: 'Início', at: { a1: [2, 9], b: [4.5, -4] }, arrows: [] },
    { caption: 'Serviço', at: { b: [2, 8.6] }, arrows: [] },
  ],
};

test('positionsAt mantém a posição de quem não se move', () => {
  const p = positionsAt(ANIM, 1);
  assert.deepEqual(p.a1, [2, 9]);
  assert.deepEqual(p.b, [2, 8.6]);
});

test('animationViewBox inclui a rede e o fundo do nosso campo', () => {
  const anim = { ...ANIM, steps: [{ caption: '', at: { a1: [4, 7], b: [4, 7] }, arrows: [] }] };
  const [x, y, w, h] = animationViewBox(anim).split(' ').map(Number);
  assert.ok(y <= 3 - 1.2, `y=${y}`);
  assert.ok(y + h >= 12 + 1.2, `fundo=${y + h}`);
  assert.ok(x <= 0 && x + w >= 9);
});
