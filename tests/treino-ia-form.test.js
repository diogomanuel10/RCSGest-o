import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultFormValues, itemToBlock, composeDescription } from '../src/training-ai-core.js';

test('defaultFormValues tira a duração da hora de início e de fim', () => {
  const v = defaultFormValues({ time: '18:30', end_time: '20:00' }, null, { rosterCount: 14, notComingCount: 3 });
  assert.equal(v.duration_min, 90);
  assert.equal(v.intensity, null);
  assert.deepEqual(v.focus, []);
  assert.equal(v.material, '');
});

test('defaultFormValues sem hora de fim deixa a duração por escrever', () => {
  const v = defaultFormValues({ time: '18:30', end_time: null }, null, { rosterCount: 14, notComingCount: 3 });
  assert.equal(v.duration_min, null);
});

test('defaultFormValues conta as atletas menos as que avisaram que não vêm', () => {
  assert.equal(defaultFormValues({}, null, { rosterCount: 14, notComingCount: 3 }).athletes, 11);
  assert.equal(defaultFormValues({}, null, { rosterCount: 2, notComingCount: 5 }).athletes, 0);
});

test('defaultFormValues aceita horas com segundos (hh:mm:ss)', () => {
  assert.equal(defaultFormValues({ time: '18:30:00', end_time: '20:15:00' }, null, { rosterCount: 0, notComingCount: 0 }).duration_min, 105);
});

test('itemToBlock recupera os pontos-chave de uma descrição composta', () => {
  const description = composeDescription({
    desenvolvimento: 'Em trios.', pontos_chave: ['Plataforma estável', 'Ler o serviço'], progressao: 'Servir mais forte.',
  });
  const b = itemToBlock({ name: 'Receção a três', category: 'tecnica', duration_min: 15, intensity: 'media', description });
  assert.deepEqual(b.pontos_chave, ['Plataforma estável', 'Ler o serviço']);
  assert.equal(b.desenvolvimento, 'Em trios.');
  assert.equal(b.progressao, 'Servir mais forte.');
  assert.equal(b.simplificacao, '');
  assert.equal(b.name, 'Receção a três');
});

test('itemToBlock de um bloco escrito à mão tem os campos todos do esquema', () => {
  const b = itemToBlock({ name: 'Jogo', category: 'outro', duration_min: null, description: 'Texto solto' });
  assert.equal(b.desenvolvimento, 'Texto solto');
  assert.equal(b.intensity, 'media');
  assert.equal(b.duration_min, 10);
  for (const k of ['objective', 'organization', 'reps', 'material', 'limitadas']) assert.equal(b[k], '');
});

test('defaultFormValues traz o material que o plano já tem', () => {
  assert.equal(defaultFormValues({}, { material: 'Bolas, cones' }, {}).material, 'Bolas, cones');
});
