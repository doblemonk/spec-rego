// L038-arith: Arithmetic: `+ - * / %` and unary minus, exact over arbitrary-precision numbers, set difference, the
// text of a result. Its row is in DESIGN.md "Leaves".
//
// OPA's arithmetic (v1/topdown/arithmetic.go over math/big) is two arithmetics. When both operands of plus, minus
// or mul are integers (1.0 and 1e3 are), the result is the exact big.Int sum, difference or product, however many
// digits it takes: 1e100 + 1 keeps its last digit. Otherwise — and always for div — both operands are read as
// math/big.Float at 64 bits of mantissa precision, the operation rounds to 64 bits (to nearest, ties to even), and
// the result prints its shortest digits — the fewest that read back as the same 64-bit float (1 / 3 is
// 0.33333333333333333334, 1.1 * 3 is 3.3000000000000000002) — padded with zeros to an integer's digits when it is
// one (1e30 + 0.5 is 1000000000000000000000000000000, the .5 rounded away; 0 * -0.5 is -0), else in exponent form
// when the decimal exponent is below -4 or at least 6 (1000000.5 + 0 is 1.0000005e+06, 999999.5 + 0 is 999999.5). rem is
// big.Int's truncated remainder, the sign of the dividend, and refuses a non-integer operand before a zero one.
// minus is also set difference; its first operand decides what the second must be.
//
// L005-eval answers these five names inside the evaluator (eval/eval/builtins.js SIMPLE_BUILTINS) as a stopgap
// until this leaf lands, and that stopgap leaves set difference and wrong operand types undefined and divides
// inexactly. Registering the table entries alone would never be reached, so this module also retires the five
// names from SIMPLE_BUILTINS: from then on the evaluator's builtin-table path (output argument, strict errors and
// all) calls the functions below, which is the form DESIGN.md "Builtins" gives a builtin.

import { SIMPLE_BUILTINS } from '../eval/eval/builtins.js';
import { decimalOf, num } from '../core/number.js';
import { builtinError, operandOf, operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isNumber, isSet, setOf } from '../core/value.js';
import { addFloat, divFloat, floatOf, floatText, mulFloat } from './arith/float.js';

for (const name of ['plus', 'minus', 'mul', 'div', 'rem']) SIMPLE_BUILTINS.delete(name);

// The exact integer of an integer-valued number, else null. (core/number.js toBigInt caps the digits; OPA's
// arithmetic does not.)
function intOf(n) {
  const d = decimalOf(n);
  if (d.sign === 0) return 0n;
  const zeros = d.exp - BigInt(d.digits.length);
  if (zeros < 0n || zeros > 2000000n) return null; // past OPA's number range; the float path answers instead
  return BigInt(d.sign) * BigInt(d.digits) * 10n ** zeros;
}

const floatResult = (f) => num(floatText(f));

// add(a, b): the RegoNumber a + b.
export function add(a, b) {
  const x = intOf(a);
  const y = intOf(b);
  if (x !== null && y !== null) return num(x + y);
  return floatResult(addFloat(floatOf(a), floatOf(b), false));
}

// subtract(a, b): the RegoNumber a - b.
export function subtract(a, b) {
  const x = intOf(a);
  const y = intOf(b);
  if (x !== null && y !== null) return num(x - y);
  return floatResult(addFloat(floatOf(a), floatOf(b), true));
}

// multiply(a, b): the RegoNumber a * b.
export function multiply(a, b) {
  const x = intOf(a);
  const y = intOf(b);
  if (x !== null && y !== null) return num(x * y);
  return floatResult(mulFloat(floatOf(a), floatOf(b)));
}

// divide(a, b): the RegoNumber a / b; throws div's errors.
export function divide(a, b) {
  if (decimalOf(b).sign === 0) throw builtinError('div', 'divide by zero');
  return floatResult(divFloat(floatOf(a), floatOf(b)));
}

function numbers(name, a, b) {
  operandOf(name, 1, a, 'number');
  operandOf(name, 2, b, 'number');
}

defineBuiltin('plus', {
  fn: ([a, b]) => {
    numbers('plus', a, b);
    return add(a, b);
  },
});

defineBuiltin('minus', {
  fn: ([a, b]) => {
    if (isNumber(a)) {
      operandOf('minus', 2, b, 'number');
      return subtract(a, b);
    }
    if (isSet(a)) {
      if (isSet(b)) return setOf([...a].filter((v) => !b.has(v)));
      // OPA's words: a number second operand must be set, any other wrong type must be number.
      throw operandTypeError('minus', 2, b, isNumber(b) ? 'set' : 'number');
    }
    throw operandTypeError('minus', 1, a, 'number', 'set');
  },
});

defineBuiltin('mul', {
  fn: ([a, b]) => {
    numbers('mul', a, b);
    return multiply(a, b);
  },
});

defineBuiltin('div', {
  fn: ([a, b]) => {
    numbers('div', a, b);
    return divide(a, b);
  },
});

defineBuiltin('rem', {
  fn: ([a, b]) => {
    numbers('rem', a, b);
    const x = intOf(a);
    const y = intOf(b);
    if (x === null || y === null) throw builtinError('rem', 'modulo on floating-point number');
    if (y === 0n) throw builtinError('rem', 'modulo by zero');
    return num(x % y);
  },
});
