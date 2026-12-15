// L021-not: Negation: `not expr`, undefined as true. Its row is in DESIGN.md "Leaves".
//
// A negated literal holds once, exactly when its expression has no solution under the bindings around it:
// undefined is true, and nothing the expression would bind escapes the negation. The core evaluator
// (core/negation.js) answers that for a plain negated expression; this leaf owns the literal's reading.
//
// Two further forms stand where the plain reading would take a term: `not { … }`, an explicit body, and
// `not (…)`, a group. OPA reads those as a body or a group only in a module that enables them
// (`import rego.v2`, `import future.keywords.not`, or `import future.keywords`); the logic-ops leaf
// registers that reading under the `logic` table's `not` key, and this literal hands those two forms
// over to it. Without the enabling import, `not {1, 2}` negates a set and `not (x)` a parenthesised
// term, as the plain reading has them. In the query the enabling import cannot be written, so the plain
// reading stands there too.

import { defineSyntax, syntaxOf } from '../core/registry.js';
import { ASSIGN, UNIFY } from '../core/syntax.js';
import { makeBuiltinRef, tryCommaIn } from '../parser/expr.js';

/** The dotted import paths written in the parser's tokens: `future.keywords.not`, `rego.v2`, and the like. */
function importPaths(p) {
  const paths = [];
  const toks = p.tokens ?? [];
  for (let i = 0; i < toks.length; i++) {
    if (toks[i].type !== 'keyword' || toks[i].value !== 'import') continue;
    const parts = [];
    let j = i + 1;
    while (j < toks.length && (toks[j].type === 'ident' || toks[j].type === 'keyword')) {
      parts.push(toks[j].value);
      if (toks[j + 1]?.value !== '.') break;
      j += 2;
    }
    if (parts.length > 0) paths.push(parts.join('.'));
  }
  return paths;
}

/** Whether `not { … }` / `not (…)` is a body or a group in this module, rather than a negated set or term. */
function notBodyEnabled(p) {
  const paths = importPaths(p);
  return paths.includes('rego.v2') || paths.includes('future.keywords.not') || paths.includes('future.keywords');
}

/** The plain negated expression, as the parser core's fallback reads one: a term, then `=`/`:=` and a term. */
function parsePlainNegation(p, start) {
  let term = tryCommaIn(p, p.parseTerm(0));
  if (p.at('=') || p.at(':=')) {
    const op = p.next();
    const right = p.parseTerm(0);
    const fnName = op.value === ':=' ? ASSIGN : UNIFY;
    term = { kind: 'Call', text: p.text(start), fn: makeBuiltinRef(fnName), args: [term, right], target: null, infix: op.value };
  }
  return { kind: 'Expr', text: p.text(start), term, negated: true, with: [] };
}

function parseNot(p, token) {
  const next = p.peek();
  if ((next.value === '{' || next.value === '(') && notBodyEnabled(p)) {
    const logicNot = syntaxOf('logic', 'not');
    if (logicNot !== undefined) return logicNot(p, null, token);
  }
  return parsePlainNegation(p, token);
}

defineSyntax('literal', 'not', parseNot);
