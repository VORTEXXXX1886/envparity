import test from 'node:test';
import assert from 'node:assert/strict';
import { findInSource, excluder } from '../src/scan.js';

// Quadratic backtracking takes seconds at this size; linear matching takes milliseconds.
const N = 100_000;
const quickly = (run) => {
  const start = Date.now();
  run();
  assert.ok(Date.now() - start < 2000, `took ${Date.now() - start} ms`);
};

test('long whitespace runs do not stall the scan', () => {
  const gap = ' '.repeat(N);
  quickly(() => findInSource(`const { A } =${gap}x\n} =${gap}x`, '.js'));
});

test('long slash runs in an exclude pattern do not stall', () => {
  quickly(() => excluder([`${'/'.repeat(N)}x`]));
});

test('the rewritten patterns still match', () => {
  const names = findInSource('const { A } = (\n  process.env);', '.js').map((f) => f.name);
  assert.deepEqual(names, ['A']);
  assert.equal(excluder(['tests//**'])('tests/a.js'), true);
});
