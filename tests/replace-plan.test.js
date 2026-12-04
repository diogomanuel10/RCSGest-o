import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planReplaceOps } from '../src/training-ai-core.js';

test('planReplaceOps insere os novos antes de apagar os antigos', () => {
  const rows = [{ name: 'A' }, { name: 'B' }];
  const ops = planReplaceOps(['x1', 'x2'], rows);
  assert.equal(ops.length, 2);
  assert.deepEqual(ops[0], { op: 'insert', rows });
  assert.deepEqual(ops[1], { op: 'delete', ids: ['x1', 'x2'] });
});

test('planReplaceOps sem blocos antigos só insere', () => {
  const rows = [{ name: 'A' }];
  assert.deepEqual(planReplaceOps([], rows), [{ op: 'insert', rows }]);
  assert.deepEqual(planReplaceOps(undefined, rows), [{ op: 'insert', rows }]);
});
