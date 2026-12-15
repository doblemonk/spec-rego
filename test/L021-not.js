// L021-not: Negation: `not expr`, undefined as true (DESIGN.md "Leaves"). Expected outcomes are
// OPA v1.23.0's: a negated literal holds once exactly when its expression has no solution, and the
// explicit-body and grouped forms `not { … }` / `not (…)` read as a body or a group only under the
// enabling import.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (body, { imports = '', input = '{"a":1,"b":2}' } = {}) => {
  const modules = [`package test\n${imports}\np if {\n${body}\n}`];
  return JSON.parse(rego({ modules, query: 'data.test.p = x', input })).map((row) => row.bindings.x);
};

test('plain negation: undefined and false hold, a solution does not', () => {
  assert.deepEqual(run('not input.zzz'), [true]);
  assert.deepEqual(run('not input.a == 2'), [true]);
  assert.deepEqual(run('not input.a == 1'), []);
  assert.deepEqual(run('not true = false'), [true]);
});

test('not { … } is an explicit body under the enabling import', () => {
  const imports = 'import future.keywords.not';
  assert.deepEqual(run('not { input.a == 1; input.b == 3 }', { imports }), [true]);
  assert.deepEqual(run('not { input.a == 1; input.b == 2 }', { imports }), []);
  assert.deepEqual(run('not { input.a == 1 }', { imports: 'import future.keywords' }), []);
  assert.deepEqual(run('not { input.a == 2 }', { imports: 'import rego.v2' }), [true]);
});

test('not (…) is a group under the enabling import', () => {
  const imports = 'import future.keywords.not';
  assert.deepEqual(run('not (input.a == 2)', { imports }), [true]);
  assert.deepEqual(run('not (input.a == 1)', { imports }), []);
});

test('without the import, braces and parens keep the plain reading', () => {
  assert.deepEqual(run('not {1, 2} == {1, 3}'), [true]);
  assert.deepEqual(run('not {1, 2} == {1, 2}'), []);
  assert.deepEqual(run('x := 1; not (x == 2)'), [true]);
});
