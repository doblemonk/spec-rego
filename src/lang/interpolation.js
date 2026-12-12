// L036-interpolation: Template strings `$"…{expr}…"` and `` $`…` ``: values as text, escapes, undefined parts.
// Its row is in DESIGN.md "Leaves".
//
// The lexeme scans a whole template into one token whose parts are literal strings and expression sources; the
// syntax entry parses each expression source as the one literal it may be (no `=`, `:=`, `not`, `some` or
// `every`, as OPA's parser refuses them there) and builds the Template node. A part's value is its text: a
// string as itself, any other value in its Rego text (core/text.js), and an undefined part is `<undefined>`,
// so a template is always defined. `\{` is a literal brace in both forms; the quoted form takes the string
// escapes besides, the raw form nothing else. A variable a part mentions must be bound around the template
// (interpolation/check.js).
import { afterStages, onStageError } from '../core/compile.js';
import { evaluate } from '../core/eval.js';
import { CODES, compileErrors, regoError } from '../core/errors.js';
import { operandOf } from '../core/operands.js';
import { defineBuiltin, defineLexeme, defineNode, defineSyntax } from '../core/registry.js';
import { textOf } from '../core/text.js';
import { equal, isObject, isScalar, objectOf, typeName } from '../core/value.js';
import { parseQuery } from '../parser/parser.js';
import { templateErrors } from './interpolation/check.js';
import { scanTemplate } from './interpolation/scan.js';

const REFUSED = /^\s*(not|some|every)(?![a-zA-Z0-9_])/;

// One expression part's term: the one literal its source may hold, its `with` modifiers kept on the term.
function parsePart(p, source) {
  if (REFUSED.test(source)) p.fail('unexpected keyword in template-string expression');
  const body = parseQuery(source);
  if (body.length !== 1 || body[0].kind !== 'Expr' || body[0].negated) {
    p.fail('expected } to end template string expression');
  }
  const { term, with: mods } = body[0];
  const fn = term.kind === 'Call' && term.fn.kind === 'Ref' && term.fn.path.length === 0
    ? term.fn.head.name
    : null;
  if (fn === 'eq') p.fail("unexpected unification ('=') in template-string expression");
  if (fn === 'assign') p.fail("unexpected assignment (':=') in template-string expression");
  // A part with modifiers rides in a one-item array term, so resolution keeps the modifiers with it; the
  // evaluator unwraps it.
  if (mods.length > 0) return { kind: 'ArrayTerm', text: term.text, items: [term], with: mods, templateWith: true };
  return term;
}

function parseTemplate(p, token) {
  if (p.adjacent() && (p.at('.') || p.at('['))) p.fail('illegal ref (head cannot be templatestring)');
  const parts = token.value.parts.map((part) => (typeof part === 'string' ? part : parsePart(p, part.expr)));
  return { kind: 'Template', text: token.text, parts, multiline: token.value.multiline };
}

// The document at `path` replaced by `value`, for a part's `with` modifiers.
function setAtPath(doc, path, value) {
  if (path.length === 0) return value;
  const [head, ...rest] = path;
  const child = isObject(doc) ? doc.get(head) : undefined;
  const kept = isObject(doc) ? doc.entries().filter(([k]) => !equal(k, head)) : [];
  return objectOf([...kept, [head, setAtPath(child, rest, value)]]);
}

function firstValue(term, env) {
  const it = evaluate(term, env)[Symbol.iterator]();
  const step = it.next();
  it.return?.();
  return step.done ? undefined : step.value[0];
}

// The env a part's `with` modifiers give it, or null when a modifier's value is undefined.
function withEnv(mods, env) {
  let ctx = env.ctx;
  for (const { target, value } of mods) {
    const v = firstValue(value, env.withContext(ctx));
    if (v === undefined) return null;
    const path = target.path.map((seg) => (seg.kind === 'Scalar' ? seg.value : undefined));
    if (path.includes(undefined)) return null;
    if (target.head.name === 'input') ctx = ctx.derive({ input: setAtPath(ctx.input, path, v) });
    else if (target.head.name === 'data') ctx = ctx.derive({ data: setAtPath(ctx.data, path, v) });
    else return null;
  }
  return env.withContext(ctx);
}

function* evalTemplate(node, env) {
  let out = '';
  for (const part of node.parts) {
    if (typeof part === 'string') {
      out += part;
      continue;
    }
    const e = part.templateWith ? withEnv(part.with, env) : env;
    const value = e === null ? undefined : firstValue(part.templateWith ? part.items[0] : part, e);
    out += value === undefined ? '<undefined>' : typeof value === 'string' ? value : textOf(value);
  }
  yield [out, env];
}

function templateString(args) {
  const parts = operandOf('internal.template_string', 1, args[0], 'array');
  let out = '';
  for (const part of parts) {
    if (typeof part === 'string') out += part;
    else if (isScalar(part)) out += textOf(part);
    else throw regoError(CODES.evalInternal, `illegal argument type: ${typeName(part)}`);
  }
  return out;
}

defineLexeme('$', scanTemplate);
defineSyntax('term', 'template', parseTemplate);
defineNode('Template', evalTemplate);
defineBuiltin('internal.template_string', { fn: templateString });

// OPA rewrites template strings before it judges calls, safety or types, and after the declaration checks:
// the undeclared-variable errors stand in front of those later families, and behind the earlier ones.
const EARLIER = /assigned above|declared above|must not shadow|conflicting rules/;
onStageError((stage, error, program) => {
  if (stage !== 'modules' || EARLIER.test(error?.message ?? '')) return false;
  const errors = templateErrors(program);
  if (errors.length > 0) throw compileErrors(errors);
  return false;
});
afterStages((program) => {
  const errors = templateErrors(program);
  if (errors.length > 0) throw compileErrors(errors);
  rewriteArgTemplates(program);
});

// A template in a function's argument pattern is judged after the body has bound its variables, as OPA's
// rewrite has it: the pattern takes a fresh variable, and the body ends by unifying it with the template.
function rewriteArgTemplates(program) {
  let fresh = 0;
  const replace = (term, eqs) => {
    if (!term || typeof term !== 'object') return term;
    if (term.kind === 'Template') {
      const name = `$template${fresh}`;
      fresh += 1;
      eqs.push({
        kind: 'Expr',
        text: term.text,
        term: {
          kind: 'Call',
          text: term.text,
          fn: { kind: 'Ref', text: 'eq', head: { kind: 'Var', name: 'eq', text: 'eq' }, path: [] },
          args: [{ kind: 'Var', name, text: name }, term],
          target: { kind: 'builtin', name: 'eq' },
          infix: '=',
        },
        negated: false,
        with: [],
      });
      return { kind: 'Var', name, text: name };
    }
    if (term.kind === 'ArrayTerm' || term.kind === 'SetTerm') {
      return { ...term, items: term.items.map((item) => replace(item, eqs)) };
    }
    if (term.kind === 'ObjectTerm') {
      return { ...term, entries: term.entries.map(([k, v]) => [replace(k, eqs), replace(v, eqs)]) };
    }
    return term;
  };
  const visit = (rule) => {
    if (rule.args) {
      const eqs = [];
      rule.args = rule.args.map((arg) => replace(arg, eqs));
      if (eqs.length > 0) rule.body = [...rule.body, ...eqs];
    }
    if (rule.else) visit(rule.else);
  };
  for (const mod of program.modules) for (const rule of mod.rules) visit(rule);
}
