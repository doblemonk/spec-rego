// L019-virtual-docs: a package as an object, variables in refs over the rule tree, dynamic dispatch (DESIGN.md
// "Rules and documents"). Expected outcomes are OPA v1.23.0's.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const bindings = (args) => JSON.parse(rego(args)).map((row) => JSON.stringify(row.bindings ?? {})).sort();
const run = (modules, query, extra = {}) => bindings({ modules, query, ...extra });

test('a variable ranges over the packages under a package, and over the root', () => {
  const modules = ['package a.b\np := 1\n', 'package a.c\nq := 2\n'];
  assert.deepEqual(run(modules, 'data.a[x] = y'), ['{"x":"b","y":{"p":1}}', '{"x":"c","y":{"q":2}}']);
  assert.deepEqual(run(modules, 'data[x][y] = z'), ['{"x":"a","y":"b","z":{"p":1}}', '{"x":"a","y":"c","z":{"q":2}}']);
  assert.deepEqual(run(modules, 'data.a[x][y] = z'), ['{"x":"b","y":"p","z":1}', '{"x":"c","y":"q","z":2}']);
});

test('dynamic dispatch: the variable picks the package, bound or not', () => {
  const modules = ['package a\nallow := true\n', 'package b\nallow := false\n'];
  assert.deepEqual(run(modules, 'data[x].allow = true'), ['{"x":"a"}']);
  assert.deepEqual(run(modules, 'x := "b"; data[x].allow = y'), ['{"x":"b","y":false}']);
  assert.deepEqual(run(modules, 'data[input.k].allow = y', { input: '{"k":"a"}' }), ['{"y":true}']);
  assert.deepEqual(run(modules, 'data[input.k].allow = y', { input: '{"k":"zzz"}' }), []);
});

test('the extent: undefined rules and functions left out, an empty package present', () => {
  const modules = ['package test\np := 1 if { false }\nf(x) := x\nq := 3\nsub.r := 4\n'];
  assert.deepEqual(run(modules, 'data.test = x'), ['{"x":{"q":3,"sub":{"r":4}}}']);
  assert.deepEqual(run(modules, 'data.test[k] = v'), ['{"k":"q","v":3}', '{"k":"sub","v":{"r":4}}']);
  assert.deepEqual(run(['package a.b\n'], 'data.a[x] = y'), ['{"x":"b","y":{}}']);
  assert.deepEqual(run(['package a.b\np := 1 if { false }\n'], 'data.a = x'), ['{"x":{"b":{}}}']);
});

test('partial rules are documents beside complete ones', () => {
  const modules = ['package test\ns contains "a"\ns contains "b"\no[k] := v if { k := "x"; v := 9 }\np := 1\n'];
  assert.deepEqual(run(modules, 'data.test = x'), ['{"x":{"o":{"x":9},"p":1,"s":["a","b"]}}']);
  assert.deepEqual(run(modules, 'data.test.s[x] = y'), ['{"x":"a","y":"a"}', '{"x":"b","y":"b"}']);
  assert.deepEqual(run(modules, 'data.test.o[x] = y'), ['{"x":"x","y":9}']);
});

test('an object rule and the rules under it are one document', () => {
  const modules = ['package test\np[k] := 1 if { k := "a" }\np.q.r := 2\n'];
  assert.deepEqual(run(modules, 'data.test.p = x'), ['{"x":{"a":1,"q":{"r":2}}}']);
  assert.deepEqual(run(modules, 'data.test.p[x] = y'), ['{"x":"a","y":1}', '{"x":"q","y":{"r":2}}']);
  const clash = ['package test\np[k] := 1 if { k := "q" }\np.q := 2\n'];
  assert.throws(() => rego({ modules: clash, query: 'data.test.p[x] = y' }),
    (err) => err.code === 'eval_conflict_error' && err.message === 'object keys must be unique');
});

test('base data beside virtual documents: the variable ranges over both', () => {
  const modules = ['package test\np := 1\n'];
  assert.deepEqual(run(modules, 'data.test[k] = v', { data: '{"test":{"r":9}}' }),
    ['{"k":"p","v":1}', '{"k":"r","v":9}']);
  assert.deepEqual(run(modules, 'data[k] = v', { data: '{"z":5}' }),
    ['{"k":"test","v":{"p":1}}', '{"k":"z","v":5}']);
  const deep = ['package test\nr.t := 2\n'];
  assert.deepEqual(run(deep, 'data.test[k] = v', { data: '{"test":{"r":{"s":1}}}' }),
    ['{"k":"r","v":{"s":1,"t":2}}']);
});

test('a conflict under the package is raised by iterating it, as by reading it whole', () => {
  const modules = ['package test\np := 1\np := 2\nq := 3\n'];
  for (const query of ['data.test = x', 'data.test[k] = v', 'data.test[k] = v; k = "q"']) {
    assert.throws(() => rego({ modules, query }),
      (err) => err.code === 'eval_conflict_error'
        && err.message.startsWith('rule data.test.p produced conflicting values:'));
  }
  assert.deepEqual(run(modules, 'data.test.q = x'), ['{"x":3}']);
});

test('keys of every type range in OPA order', () => {
  const modules = ['package test\np[10] := "a"\np[2] := "b"\np[true] := "c"\np["s"] := "d"\n'];
  assert.deepEqual(run(modules, 'data.test.p[k] = v'),
    ['{"k":"s","v":"d"}', '{"k":10,"v":"a"}', '{"k":2,"v":"b"}', '{"k":true,"v":"c"}']);
});

test('a with replacement shadows the rules under it for a variable segment', () => {
  const modules = ['package generated\nq["a"] := 1\nq["b"] := 2\nr := 5\n'];
  assert.deepEqual(run(modules, 'data.generated.q[x] = y with data.generated.q as {"a": 3, "c": 4}', { data: '{}' }),
    ['{"x":"a","y":3}', '{"x":"c","y":4}']);
  assert.deepEqual(run(modules, 'data.generated[k] = v with data.generated.q as {"a": 3}', { data: '{}' }),
    ['{"k":"q","v":{"a":3}}', '{"k":"r","v":5}']);
});
