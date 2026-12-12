// L036-interpolation: template strings (DESIGN.md "Leaves"). Expected outcomes are OPA v1.23.0's.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const input = '{"xs":[10,20],"s":"hi","o":{"a":1}}';
const run = (query, extra = {}) => rego({ query, input, ...extra });
const bindings = (query, extra) => JSON.parse(run(query, extra)).map((row) => row.bindings ?? {});

function fails(query, code, message, extra = {}) {
  assert.throws(() => run(query, extra), (err) => {
    assert.deepEqual([err.name, err.code, err.message], ['RegoError', code, message]);
    return true;
  });
}

test('literal text and escapes', () => {
  assert.deepEqual(bindings('x = $""'), [{ x: '' }]);
  assert.deepEqual(bindings('x = $"foo bar"'), [{ x: 'foo bar' }]);
  assert.deepEqual(bindings(String.raw`x = $"\t\n\"\\"`), [{ x: '\t\n"\\' }]);
  assert.deepEqual(bindings(String.raw`x = $"\{42} \\{42}"`), [{ x: '{42} \\42' }]);
  assert.deepEqual(bindings('x = $`foo\nbar`'), [{ x: 'foo\nbar' }]);
  assert.deepEqual(bindings('x = $`\\{42} \\\\{42} \\n`'), [{ x: '{42} \\{42} \\n' }]);
});

test('parts as text', () => {
  assert.deepEqual(bindings('x = $"{42}, {13.37}, {true}, {"foo"}, {null}, {false}"'),
    [{ x: '42, 13.37, true, foo, null, false' }]);
  assert.deepEqual(bindings('x = $"{[]}, {[1, "a"]}, {set()}, {{42}}, {{}}, {{"a": "b"}}"'),
    [{ x: '[], [1, "a"], set(), {42}, {}, {"a": "b"}' }]);
  assert.deepEqual(bindings('x = $"{input.s} {input.o} {input.xs}"'), [{ x: 'hi {"a": 1} [10, 20]' }]);
  assert.deepEqual(bindings('x = $"{input.zzz}, {data.y}"'), [{ x: '<undefined>, <undefined>' }]);
  assert.deepEqual(bindings('a := "foo"; x = $"{a} {$"{a}"}"'), [{ a: 'foo', x: 'foo foo' }]);
  assert.deepEqual(bindings('i = 1; x = $"{input.xs[i]}"'), [{ i: 1, x: '20' }]);
});

test('a template in a rule and as a function argument', () => {
  const modules = ['package test\na := "foo"\np := $"{a} {input.s}"\nf($"{x} {input.s}") := x if { x = "foo" }'];
  assert.deepEqual(bindings('x = data.test.p', { modules }), [{ x: 'foo hi' }]);
  assert.deepEqual(bindings('x = data.test.f("foo hi")', { modules }), [{ x: 'foo' }]);
  assert.deepEqual(bindings('x = data.test.f("bar hi")', { modules }), []);
});

test('with inside a part', () => {
  const modules = ['package test\na := input.a\np := x if { x := $"foo {a with input as {"a": 42}}" }'];
  assert.deepEqual(bindings('x = data.test.p', { modules }), [{ x: 'foo 42' }]);
});

test('internal.template_string', () => {
  assert.deepEqual(bindings('x = internal.template_string([1, "a", null, true])'), [{ x: '1anulltrue' }]);
  assert.deepEqual(bindings('x = internal.template_string([])'), [{ x: '' }]);
  fails('x = internal.template_string([[1]])', 'eval_internal_error', 'illegal argument type: array');
  assert.deepEqual(bindings('x = internal.template_string(input.s)'), []);
  fails('x = internal.template_string(input.s)', 'eval_type_error',
    'internal.template_string: operand 1 must be array but got string', { strict: true });
});

test('parse errors', () => {
  fails('x = $"{"', 'rego_parse_error', 'non-terminated string');
  fails('x = $"{}"', 'rego_parse_error', 'expected } to end template string expression');
  fails(String.raw`x = $"\q"`, 'rego_parse_error', 'illegal escape sequence');
  fails('x = $"{y = 1}"', 'rego_parse_error', "unexpected unification ('=') in template-string expression");
  fails('x = $"{y := 1}"', 'rego_parse_error', "unexpected assignment (':=') in template-string expression");
  fails('x = $"a"[0]', 'rego_parse_error', 'illegal ref (head cannot be templatestring)');
});

test('variable errors', () => {
  fails('x = $"{input.xs[i]}"', 'rego_compile_error', 'var i is undeclared');
  fails('x = $"{input.xs[_]}"', 'rego_compile_error', 'var _ is undeclared');
  fails('q = $"{[y]}"', 'rego_compile_error', 'var y is undeclared');
  fails('x = $"{y}"; y := 1', 'rego_compile_error', 'var y referenced above');
  fails('i := $"{input.xs[i]}"', 'rego_compile_error', 'var i referenced above');
  fails('x = $"{[x]}"', 'rego_unsafe_var_error', 'var x is unsafe');
  fails('x = $"{nosuchfn(1)}"', 'rego_type_error', 'undefined function nosuchfn');
});
