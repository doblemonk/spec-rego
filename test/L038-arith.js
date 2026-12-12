// L038-arith: arithmetic `+ - * / %`, unary minus and set difference (DESIGN.md "Leaves"). Expected outcomes and
// result texts are OPA v1.23.0's: exact big-integer arithmetic when both operands are integers, otherwise
// math/big.Float at 64 bits of mantissa, printed in its shortest digits.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';
import { num } from '../src/core/number.js';
import { add, divide, multiply, subtract } from '../src/builtins/arith.js';

const value = (query, extra = {}) => {
  const rows = JSON.parse(rego({ query, ...extra }));
  return rows.length === 0 ? undefined : rows[0].bindings.x;
};
// The result text of `x := <expr>`, where the number's own text is the point.
const text = (expr, extra = {}) => {
  const out = rego({ query: `x := ${expr}`, ...extra });
  const m = /"x":(-?[0-9][0-9.eE+-]*)/.exec(out);
  return m === null ? undefined : m[1];
};
const strictError = (query, extra = {}) => {
  try {
    rego({ query, strict: true, ...extra });
  } catch (err) {
    assert.equal(err.name, 'RegoError');
    return [err.code, err.message];
  }
  assert.fail(`no error for ${query}`);
};

test('integer operands are exact, however many digits', () => {
  assert.equal(text('1 + 2'), '3');
  assert.equal(text('1.0 + 1'), '2');
  assert.equal(text('1e10 + 1'), '10000000001');
  assert.equal(text('123456789012345678901234567890 + 1'), '123456789012345678901234567891');
  assert.equal(text('9007199254740993 + 1'), '9007199254740994');
  assert.equal(text('1e100 + 1'), `1${'0'.repeat(99)}1`);
  assert.equal(text('1000000 * 1000000'), '1000000000000');
  assert.equal(text('2.5 - 2.5'), '0');
  assert.equal(text('5 - 8'), '-3');
  assert.equal(value('x := 1 + 2 * 3'), 7);
  assert.equal(value('x := (1 + 2) * 3'), 9);
});

test('otherwise 64-bit float arithmetic, shortest-digit text', () => {
  assert.equal(text('0.1 + 0.2'), '0.3');
  assert.equal(text('1.1 * 3'), '3.3000000000000000002');
  assert.equal(text('1.5 * 2'), '3');
  assert.equal(text('2.675 * 100'), '267.5');
  assert.equal(text('123456789.123456789 + 0'), '1.23456789123456789e+08');
  assert.equal(text('999999.5 + 0'), '999999.5');
  assert.equal(text('1000000.5 + 0'), '1.0000005e+06');
  assert.equal(text('0.0001 + 0'), '0.0001');
  assert.equal(text('0.00001 + 0'), '1e-05');
  assert.equal(text('1e30 + 0.5'), `1${'0'.repeat(30)}`);
  assert.equal(text('12345678901234567890.5 + 0'), '12345678901234567890');
  assert.equal(text('3.141592653589793238462643383279 + 0'), '3.1415926535897932385');
  assert.equal(text('0 * -0.5'), '-0');
  assert.equal(text('1e-9999 + 0'), '1e-9999');
  // The exact tie reads up: reading the text rounds through 128 bits first, as big.ParseFloat does.
  assert.equal(text('1.0000000000000000000542101086242752217003726400434970855712890625 + 0'), '1.0000000000000000001');
  assert.equal(text('plus(1, 5.42101086242752217003726400434970855712890625e-20)'), '1');
});

test('division is always the float path', () => {
  assert.equal(text('1 / 3'), '0.33333333333333333334');
  assert.equal(text('2 / 3'), '0.6666666666666666667');
  assert.equal(text('10 / 3'), '3.3333333333333333333');
  assert.equal(text('100 / 7'), '14.285714285714285714');
  assert.equal(text('5 / 2'), '2.5');
  assert.equal(text('7 / 1'), '7');
  assert.equal(text('0.5 / 0.25'), '2');
  assert.equal(text('div(0, -1)'), '-0');
  assert.equal(text('123456789012345678901234567890 / 1'), '123456789012345678900000000000');
  assert.equal(text('1 / 1e9999'), '1e-9999');
  assert.equal(value('x := 1 / 0'), undefined);
  assert.deepEqual(strictError('x := 1 / 0'), ['eval_builtin_error', 'div: divide by zero']);
  assert.deepEqual(strictError('x := div(1, 0.0)'), ['eval_builtin_error', 'div: divide by zero']);
});

test('rem is the truncated remainder, integers only', () => {
  assert.equal(text('5 % 3'), '2');
  assert.equal(text('rem(0 - 5, 3)'), '-2');
  assert.equal(text('rem(5, 0 - 3)'), '2');
  assert.equal(text('5.0 % 3'), '2');
  assert.equal(text('rem(100000000000000000000000000000, 7)'), '5');
  assert.equal(text('1e100 % 7'), '4');
  assert.equal(value('x := 5 % 0'), undefined);
  assert.deepEqual(strictError('x := 5 % 0'), ['eval_builtin_error', 'rem: modulo by zero']);
  assert.deepEqual(strictError('x := 5.5 % 2'), ['eval_builtin_error', 'rem: modulo on floating-point number']);
  assert.deepEqual(strictError('x := rem(5.5, 0)'), ['eval_builtin_error', 'rem: modulo on floating-point number']);
});

test('minus is set difference', () => {
  assert.deepEqual(value('x := {1, 2, 3} - {2}'), [1, 3]);
  assert.deepEqual(value('x := {1.0, 2} - {1}'), [2]);
  assert.deepEqual(value('x := {1, 2} - {3, 4}'), [1, 2]);
  assert.deepEqual(value('x := set() - {1}'), []);
  assert.deepEqual(value('x := minus({1, 2}, {1, 2})'), []);
});

test('unary minus and the output argument', () => {
  assert.equal(text('-input.a', { input: '{"a":2.5}' }), '-2.5');
  assert.equal(text('-input.a', { input: '{"a":5}' }), '-5');
  assert.equal(value('plus(1, 2, x)'), 3);
  assert.deepEqual(JSON.parse(rego({ query: 'minus({1, 2}, {2}, x)' }))[0].bindings.x, [1]);
});

test('operand type errors, in OPA\'s words', () => {
  const input = '{"a":"s","b":1}';
  assert.equal(value('x := input.a + input.b', { input }), undefined);
  assert.deepEqual(strictError('x := input.a + input.b', { input }),
    ['eval_type_error', 'plus: operand 1 must be number but got string']);
  assert.deepEqual(strictError('x := input.b + input.a', { input }),
    ['eval_type_error', 'plus: operand 2 must be number but got string']);
  assert.deepEqual(strictError('x := input.a * input.b', { input: '{"a":[1],"b":1}' }),
    ['eval_type_error', 'mul: operand 1 must be number but got array']);
  assert.deepEqual(strictError('x := input.a / input.b', { input: '{"a":1,"b":null}' }),
    ['eval_type_error', 'div: operand 2 must be number but got null']);
  assert.deepEqual(strictError('x := input.a % input.b', { input: '{"a":true,"b":1}' }),
    ['eval_type_error', 'rem: operand 1 must be number but got boolean']);
  assert.deepEqual(strictError('x := input.a - input.b', { input }),
    ['eval_type_error', 'minus: operand 1 must be one of {number, set} but got string']);
  assert.deepEqual(strictError('x := input.b - input.a', { input }),
    ['eval_type_error', 'minus: operand 2 must be number but got string']);
  assert.deepEqual(strictError('x := {1} - input.b', { input: '{"b":1}' }),
    ['eval_type_error', 'minus: operand 2 must be set but got number']);
  assert.deepEqual(strictError('x := {1} - input.b', { input: '{"b":"s"}' }),
    ['eval_type_error', 'minus: operand 2 must be number but got string']);
  assert.deepEqual(strictError('x := input.a - {1}', { input: '{"a":1}' }),
    ['eval_type_error', 'minus: operand 2 must be number but got set']);
});

test('the exported operations', () => {
  assert.equal(add(num('0.1'), num('0.2')).text, '0.3');
  assert.equal(add(num('1e100'), num('1')).text, `1${'0'.repeat(99)}1`);
  assert.equal(subtract(num('0.5'), num('1')).text, '-0.5');
  assert.equal(multiply(num('1.1'), num('3')).text, '3.3000000000000000002');
  assert.equal(divide(num('1'), num('3')).text, '0.33333333333333333334');
  assert.throws(() => divide(num('1'), num('0')), (err) => {
    assert.deepEqual([err.name, err.code, err.message], ['RegoError', 'eval_builtin_error', 'div: divide by zero']);
    return true;
  });
});
