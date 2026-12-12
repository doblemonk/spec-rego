// L038-arith's float arithmetic: math/big.Float at 64 bits of mantissa precision, as OPA's topdown/arithmetic.go
// uses it — reading a number's text (big.ParseFloat, through 128-bit powers of five), the four operations, and the
// shortest-digit text of a result (big.Float Text with precision -1). ../arith.js decides when this path, rather
// than exact integer arithmetic, answers.

// A binary float, math/big.Float: value = (neg ? -1 : 1) * mant * 2^(exp - prec), mant 0 (a signed zero) or in
// [2^(prec-1), 2^prec). Arithmetic operands and results are prec 64; reading a number's text goes through prec
// 128 and 192 on the way (see floatOf).
const bitLen = (x) => x.toString(2).length;

// The prec-bit float nearest (ties to even) to (neg ? -1 : 1) * numer / denom * 2^pow2, numer and denom positive.
function roundFloat(neg, numer, denom, pow2, prec) {
  const mantMin = 1n << BigInt(prec - 1);
  const mantMax = 1n << BigInt(prec);
  let exp = bitLen(numer) - bitLen(denom) + pow2 + 1; // within one of the truth; the loop settles it
  for (;;) {
    const shift = prec - exp + pow2;
    const n = shift >= 0 ? numer << BigInt(shift) : numer;
    const d = shift >= 0 ? denom : denom << BigInt(-shift);
    let mant = n / d;
    const twice = 2n * (n % d);
    if (mant >= mantMax) {
      exp += 1;
      continue;
    }
    if (mant < mantMin) {
      exp -= 1;
      continue;
    }
    if (twice > d || (twice === d && mant % 2n === 1n)) mant += 1n;
    if (mant === mantMax) {
      mant = mantMin;
      exp += 1;
    }
    return { neg, mant, exp, prec };
  }
}

// x * y rounded to prec bits (big.Float Mul into a receiver of that precision).
function mulPrec(x, y, prec) {
  const neg = x.neg !== y.neg;
  if (x.mant === 0n || y.mant === 0n) return { neg, mant: 0n, exp: 0, prec };
  return roundFloat(neg, x.mant * y.mant, 1n, x.exp - x.prec + y.exp - y.prec, prec);
}

const POW5_SMALL = [1n, 5n, 25n, 125n, 625n, 3125n, 15625n, 78125n, 390625n, 1953125n, 9765625n, 48828125n,
  244140625n, 1220703125n, 6103515625n, 30517578125n, 152587890625n, 762939453125n, 3814697265625n,
  19073486328125n, 95367431640625n, 476837158203125n, 2384185791015625n, 11920928955078125n,
  59604644775390625n, 298023223876953125n, 1490116119384765625n, 7450580596923828125n];

// 5^n as a prec-bit float, by big.Float's pow5: exact up to 5^27, then binary exponentiation with the running
// square at prec + 64 bits, each product rounded to its receiver's precision.
function pow5(n, prec) {
  if (n <= 27) return roundFloat(false, POW5_SMALL[n], 1n, 0, prec);
  let z = roundFloat(false, POW5_SMALL[27], 1n, 0, prec);
  let f = roundFloat(false, 5n, 1n, 0, prec + 64);
  for (let m = n - 27; m > 0; m = Math.floor(m / 2)) {
    if (m % 2 === 1) z = mulPrec(z, f, prec);
    f = mulPrec(f, f, prec + 64);
  }
  return z;
}

// The number read as a 64-bit float, as big.ParseFloat(text, 10, 64, ToNearestEven) reads it: the digit string as
// an integer mantissa, scaled by 5^exp5 (exp5 the decimal exponent of the last digit) computed at 128 bits, the
// product or quotient then rounded to 64. That intermediate rounding is observable: the exact tie
// 1.0000000000000000000542101086242752217003726400434970855712890625 reads as 1.0000000000000000001, not 1.
export function floatOf(n) {
  const m = /^(-?)([0-9]+)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?$/.exec(n.text);
  const neg = m[1] === '-';
  const mantissa = BigInt(m[2] + (m[3] ?? ''));
  if (mantissa === 0n) return { neg, mant: 0n, exp: 0, prec: 64 };
  const exp5 = Number(m[4] ?? '0') - (m[3] ?? '').length;
  if (exp5 === 0) return roundFloat(neg, mantissa, 1n, 0, 64);
  if (exp5 > 0) {
    const p = pow5(exp5, 128);
    return roundFloat(neg, mantissa * p.mant, 1n, exp5 + p.exp - 128, 64);
  }
  const p = pow5(-exp5, 128);
  return roundFloat(neg, mantissa, p.mant, exp5 - (p.exp - 128), 64);
}

export function addFloat(x, y, subtract) {
  const yNeg = y.neg !== subtract;
  if (x.mant === 0n && y.mant === 0n) return { neg: x.neg && yNeg, mant: 0n, exp: 0 };
  if (x.mant === 0n) return { neg: yNeg, mant: y.mant, exp: y.exp };
  if (y.mant === 0n) return x;
  if (Math.abs(x.exp - y.exp) > 200) return x.exp > y.exp ? x : { neg: yNeg, mant: y.mant, exp: y.exp };
  const e = Math.min(x.exp, y.exp);
  const sum = (x.neg ? -1n : 1n) * (x.mant << BigInt(x.exp - e)) + (yNeg ? -1n : 1n) * (y.mant << BigInt(y.exp - e));
  if (sum === 0n) return { neg: false, mant: 0n, exp: 0 };
  return roundFloat(sum < 0n, sum < 0n ? -sum : sum, 1n, e - 64, 64);
}

export function mulFloat(x, y) {
  const neg = x.neg !== y.neg;
  if (x.mant === 0n || y.mant === 0n) return { neg, mant: 0n, exp: 0 };
  return roundFloat(neg, x.mant * y.mant, 1n, x.exp + y.exp - 128, 64);
}

export function divFloat(x, y) {
  const neg = x.neg !== y.neg;
  if (x.mant === 0n) return { neg, mant: 0n, exp: 0 };
  return roundFloat(neg, x.mant, y.mant, x.exp - y.exp, 64);
}

// The exact decimal digits of mant * 2^e as {digits, exp}: value = 0.digits * 10^exp, no trailing zero.
function exactDecimal(mant, e) {
  if (e >= 0) {
    const s = (mant << BigInt(e)).toString();
    return { digits: s.replace(/0+$/, ''), exp: s.length };
  }
  const s = (mant * 5n ** BigInt(-e)).toString();
  return { digits: s.replace(/0+$/, ''), exp: s.length + e };
}

const digitAt = (d, i) => (i >= 0 && i < d.digits.length ? d.digits[i] : '0');

// math/big decimal.roundDown / roundUp / round, on the digit string of d.
function roundDown(d, n) {
  if (n < 0 || n >= d.digits.length) return d;
  return { digits: d.digits.slice(0, n).replace(/0+$/, ''), exp: d.exp };
}

function roundUp(d, n) {
  if (n < 0 || n >= d.digits.length) return d;
  const digits = [...d.digits];
  while (n > 0 && digits[n - 1] >= '9') n -= 1;
  if (n === 0) return { digits: '1', exp: d.exp + 1 };
  digits[n - 1] = String.fromCharCode(digits[n - 1].charCodeAt(0) + 1);
  return { digits: digits.slice(0, n).join(''), exp: d.exp };
}

function roundNearest(d, n) {
  if (n < 0 || n >= d.digits.length) return d;
  const up = d.digits[n] === '5' && n + 1 === d.digits.length
    ? n > 0 && (d.digits.charCodeAt(n - 1) - 48) % 2 === 1
    : d.digits[n] >= '5';
  return up ? roundUp(d, n) : roundDown(d, n);
}

// big.Float's roundShortest: the fewest decimal digits that read back as f, from the exact digits of f and of
// f -/+ half an ulp (the bounds read back as f only when its mantissa is even).
function shortestDecimal(f, e) {
  let d = exactDecimal(f.mant, e);
  const lower = exactDecimal(2n * f.mant - 1n, e - 1);
  const upper = exactDecimal(2n * f.mant + 1n, e - 1);
  const inclusive = f.mant % 2n === 0n;
  for (let i = 0; i < d.digits.length; i++) {
    const m = d.digits[i];
    const l = digitAt(lower, i);
    const u = digitAt(upper, i);
    const okDown = l !== m || (inclusive && i + 1 === lower.digits.length);
    const okUp = m !== u && (inclusive || m.charCodeAt(0) + 1 < u.charCodeAt(0) || i + 1 < upper.digits.length);
    if (okDown && okUp) return roundNearest(d, i + 1);
    if (okDown) return roundDown(d, i + 1);
    if (okUp) return roundUp(d, i + 1);
  }
  return d;
}

// The text of a float result: its shortest digits, laid out as Text('f', -1) when the float is an integer
// (shortest digits padded with zeros: 1e30 + 0.5 prints thirty zeros after the 1, and a rounded quotient keeps
// only its shortest digits), else as Text('g', -1) (exponent form when the decimal exponent is below -4 or at
// least 6).
export function floatText(f) {
  if (f.mant === 0n) return f.neg ? '-0' : '0';
  const e = f.exp - 64;
  const isInt = e >= 0 || (e >= -400000 && f.mant % (1n << BigInt(-e)) === 0n);

  if (Math.abs(e) > 400000) {
    // Beyond OPA's number range ("number too big"): shortest digits from the mantissa alone, near enough.
    const log10v = Math.log10(Number(f.mant) / 2 ** 64) + (e + 64) * Math.LOG10E * Math.LN2;
    const exp10 = Math.floor(log10v) + 1;
    const digits = String(Math.round(10 ** (log10v - exp10 + 17))).replace(/0+$/, '');
    const sign = f.neg ? '-' : '';
    if (isInt) return sign + digits.padEnd(exp10, '0');
    const exp = exp10 - 1;
    return `${sign}${digits[0]}.${digits.slice(1)}e${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
  }

  const d = shortestDecimal(f, e);

  const sign = f.neg ? '-' : '';
  const exp = d.exp - 1;
  if (!isInt && (exp < -4 || exp >= 6)) {
    const frac = d.digits.slice(1);
    const mant = frac === '' ? d.digits[0] : `${d.digits[0]}.${frac}`;
    return `${sign}${mant}e${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
  }
  let int = '0';
  if (d.exp > 0) int = d.digits.slice(0, d.exp).padEnd(d.exp, '0');
  const prec = Math.max(d.digits.length - d.exp, 0);
  if (prec === 0) return `${sign}${int}`;
  let frac = '';
  for (let i = 0; i < prec; i++) frac += digitAt(d, d.exp + i);
  return `${sign}${int}.${frac}`;
}
