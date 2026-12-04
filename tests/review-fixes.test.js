import { test } from 'node:test';
import assert from 'node:assert/strict';
import { animationKey, cleanAnimation } from '../src/training-ai-core.js';
import { finalText, retryContent, validateSwap, canRetry, usageOf } from '../supabase/functions/_shared/training-ai.js';

// Important 1 — uma animação pedida para o exercício antigo não pode ficar no novo.
test('animationKey muda quando o exercício é trocado ou editado', () => {
  const a = { id: 'x', name: 'Receção em W', organization: 'Trios', description: 'Texto' };
  assert.equal(animationKey(a), animationKey({ ...a }));
  assert.notEqual(animationKey(a), animationKey({ ...a, name: 'Jogo 4x4' }));
  assert.notEqual(animationKey(a), animationKey({ ...a, description: 'Outro' }));
  assert.notEqual(animationKey(a), animationKey({ ...a, organization: 'Pares' }));
});

// Important 2 — coordenadas de uma animação gravada à mão não podem levar HTML.
test('cleanAnimation reduz coordenadas a números e tipos à lista conhecida', () => {
  const evil = '"/><image href=x onerror=alert(1)>';
  const out = cleanAnimation({
    view: 'meio',
    pieces: [{ id: 'a', kind: 'atleta"><script>', side: 'nos', label: 'A' }],
    steps: [{ caption: 'c', at: { a: [evil, '4'] }, arrows: [{ from: [evil, 1], to: [2, 3], kind: 'x"' }] }],
  });
  assert.deepEqual(out.steps[0].at.a, [0, 4]);
  assert.deepEqual(out.steps[0].arrows[0].from, [0, 1]);
  assert.equal(out.steps[0].arrows[0].kind, 'corrida');
  assert.equal(out.pieces[0].kind, 'atleta');
});

test('cleanAnimation aguenta lixo sem rebentar', () => {
  const out = cleanAnimation({ steps: 'x', pieces: null });
  assert.deepEqual(out.pieces, []);
  assert.deepEqual(out.steps, []);
});

// Important 3 — fallback a meio da resposta.
test('finalText lê o texto depois do último bloco fallback', () => {
  const content = [
    { type: 'thinking', thinking: 'a', signature: 's' },
    { type: 'text', text: '{"tit' },
    { type: 'fallback' },
    { type: 'thinking', thinking: 'b', signature: 't' },
    { type: 'text', text: '{"title":"ok"}' },
  ];
  assert.equal(finalText(content), '{"title":"ok"}');
  assert.equal(finalText([{ type: 'text', text: 'só' }]), 'só');
  assert.equal(finalText([]), '');
});

test('retryContent tira o raciocínio anterior ao último fallback', () => {
  const content = [
    { type: 'thinking', thinking: 'a', signature: 's' },
    { type: 'redacted_thinking', data: 'r' },
    { type: 'text', text: '{"tit' },
    { type: 'fallback' },
    { type: 'thinking', thinking: 'b', signature: 't' },
    { type: 'text', text: '{}' },
  ];
  const out = retryContent(content);
  assert.equal(out.filter((b) => b.type === 'thinking' && b.thinking === 'a').length, 0);
  assert.equal(out.filter((b) => b.type === 'redacted_thinking').length, 0);
  assert.ok(out.some((b) => b.type === 'thinking' && b.thinking === 'b'));
  assert.deepEqual(retryContent([{ type: 'text', text: 'x' }]), [{ type: 'text', text: 'x' }]);
});

test('usageOf soma as tentativas quando o fallback as reporta', () => {
  assert.deepEqual(usageOf({ input_tokens: 10, output_tokens: 5 }), { input: 10, output: 5 });
  assert.deepEqual(usageOf({ input_tokens: 10, cache_read_input_tokens: 2, output_tokens: 5,
    iterations: [{ input_tokens: 7, output_tokens: 3 }, { input_tokens: 10, cache_read_input_tokens: 2, output_tokens: 5 }] }),
    { input: 19, output: 8 });
});

// Important 4 — não arrancar uma segunda chamada paga que já não cabe no tempo do pedido.
test('canRetry só deixa repetir antes do prazo', () => {
  assert.equal(canRetry(0, 30_000), true);
  assert.equal(canRetry(0, 80_000), false);
});

// Minor 1 (re-graduado) — a troca mantém a duração do exercício.
test('validateSwap recusa um exercício com duração muito diferente', () => {
  const block = { name: 'X', category: 'tecnica', intensity: 'media', duration_min: 40 };
  assert.ok(validateSwap(block, 15).some((e) => /15/.test(e)));
  assert.deepEqual(validateSwap({ ...block, duration_min: 17 }, 15), []);
  assert.deepEqual(validateSwap(undefined, 15), ['bloco em falta']);
});
