// The template-string variable checks (DESIGN.md "Leaves", L036-interpolation): a variable a template part
// mentions is captured from the scope around the template, so it must be bound there. A part that is one
// variable alone is a plain use (the unsafe-variable check judges it); a variable mentioned anywhere else in a
// part, and bound nowhere around it, is `var x is undeclared`, and one whose `:=` stands at or below the
// template is `var x referenced above`, as OPA v1.23.0's template rewrite reports them.
import { catalogueEntry } from '../../core/catalogue.js';
import { patternVars } from '../../compiler/modules/safety.js';

const ROOTS = new Set(['data', 'input']);
const show = (name) => (/^_\$\d+$/.test(name) ? '_' : name);

function callName(term) {
  if (term.target?.kind === 'builtin') return term.target.name;
  if (term.fn.kind !== 'Ref' || term.fn.head.kind !== 'Var') return null;
  const parts = [term.fn.head.name];
  for (const seg of term.fn.path) {
    if (seg.kind !== 'Scalar' || typeof seg.value !== 'string') return null;
    parts.push(seg.value);
  }
  return parts.join('.');
}

function addPatternVars(term, produced) {
  const vars = [];
  patternVars(term, vars);
  for (const v of vars) produced.add(v);
}

function producedInCall(term, produced) {
  const name = callName(term);
  if (name === 'assign') {
    addPatternVars(term.args[0], produced);
    producedInTerm(term.args[1], produced);
    return;
  }
  if (name === 'eq') {
    for (const side of term.args) {
      addPatternVars(side, produced);
      producedInTerm(side, produced);
    }
    return;
  }
  for (const arg of term.args) producedInTerm(arg, produced);
  const arity = name === null ? undefined : catalogueEntry(name)?.arity;
  if (arity !== undefined && term.args.length === arity + 1) addPatternVars(term.args[arity], produced);
  if (name === 'internal.member_2' || name === 'internal.member_3') {
    addPatternVars(term.args[0], produced);
    if (name === 'internal.member_3') addPatternVars(term.args[1], produced);
  }
}

// The variables `term` binds when it is evaluated in a body: a ref's path variables, a call's output and
// membership variables, and whatever its subterms bind. A template and a comprehension bind nothing outside
// themselves.
function producedInTerm(term, produced) {
  if (!term || typeof term !== 'object') return;
  if (term.kind === 'Ref') {
    producedInTerm(term.head, produced);
    for (const seg of term.path) {
      if (seg.kind === 'Var') produced.add(seg.name);
      else producedInTerm(seg, produced);
    }
  } else if (term.kind === 'Call') {
    producedInCall(term, produced);
  } else if (term.kind === 'ArrayTerm' || term.kind === 'SetTerm') {
    for (const item of term.items) producedInTerm(item, produced);
  } else if (term.kind === 'ObjectTerm') {
    for (const [k, v] of term.entries) {
      producedInTerm(k, produced);
      producedInTerm(v, produced);
    }
  }
}

// The variables one literal binds.
function producedInLiteral(lit) {
  const produced = new Set();
  for (const m of lit.with ?? []) producedInTerm(m.value, produced);
  if (lit.negated) return produced;
  if (lit.kind === 'Expr') producedInTerm(lit.term, produced);
  else if (lit.kind === 'SomeIn') {
    producedInTerm(lit.domain, produced);
    const vars = [];
    if (lit.key) patternVars(lit.key, vars);
    patternVars(lit.value, vars);
    for (const v of vars) produced.add(v);
  } else if (lit.kind === 'Every') {
    producedInTerm(lit.domain, produced);
  } else if (lit.kind === 'And' || lit.kind === 'Or') {
    for (const v of producedInBody(lit.left, [])) produced.add(v);
    for (const v of producedInBody(lit.right, [])) produced.add(v);
  }
  return produced;
}

// The variables a body binds, over the whole body: what a template in it may capture.
function producedInBody(body, initial) {
  const produced = new Set(initial);
  for (const lit of body) for (const v of producedInLiteral(lit)) produced.add(v);
  return produced;
}

// The `:=` targets of a body by literal index, for the referenced-above check.
function assignsInBody(body) {
  const out = [];
  body.forEach((lit, index) => {
    if (lit.kind === 'Expr' && lit.term.kind === 'Call' && callName(lit.term) === 'assign') {
      const vars = [];
      patternVars(lit.term.args[0], vars);
      for (const name of vars) out.push({ name, index });
    }
  });
  return out;
}

function mention(name, whole, ctx, seen, errors) {
  if (ROOTS.has(name) || seen.has(name)) return;
  seen.add(name);
  if (ctx.pending.has(name)) {
    errors.push({ code: 'rego_compile_error', message: `var ${show(name)} referenced above` });
  } else if (whole || ctx.scope.has(name)) {
    // A plain use, or a variable bound around the template: nothing to report.
  } else if (ctx.same.has(name)) {
    // Bound only by the template's own literal, as in `x = $"{[x]}"`: unsafe, as OPA reports it.
    errors.push({ code: 'rego_unsafe_var_error', message: `var ${show(name)} is unsafe` });
  } else {
    errors.push({ code: 'rego_compile_error', message: `var ${show(name)} is undeclared` });
  }
}

// Every variable a part mentions, a nested template's parts included (each such template is also checked on
// its own, as OPA reports a variable of a nested part at each level). A comprehension's insides are its own
// scope: only templates in there are checked, by walkTerm.
function mentions(term, whole, ctx, seen, errors) {
  if (!term || typeof term !== 'object') return;
  switch (term.kind) {
    case 'Var':
      mention(term.name, whole, ctx, seen, errors);
      break;
    case 'Ref':
      if (term.head.kind === 'Var') mention(term.head.name, false, ctx, seen, errors);
      else mentions(term.head, false, ctx, seen, errors);
      for (const seg of term.path) mentions(seg, false, ctx, seen, errors);
      break;
    case 'Call':
      for (const seg of term.fn.path ?? []) mentions(seg, false, ctx, seen, errors);
      for (const arg of term.args) mentions(arg, false, ctx, seen, errors);
      break;
    case 'ArrayTerm':
    case 'SetTerm':
      mentionsItems(term, ctx, seen, errors);
      break;
    case 'ObjectTerm':
      for (const [k, v] of term.entries) {
        mentions(k, false, ctx, seen, errors);
        mentions(v, false, ctx, seen, errors);
      }
      break;
    case 'Template':
      for (const part of term.parts) {
        if (typeof part !== 'string') mentions(part, part.kind === 'Var', ctx, seen, errors);
      }
      break;
    default:
      break;
  }
}

function mentionsItems(term, ctx, seen, errors) {
  if (term.templateWith) {
    mentions(term.items[0], term.items[0].kind === 'Var', ctx, seen, errors);
    for (const m of term.with ?? []) mentions(m.value, false, ctx, seen, errors);
  } else {
    for (const item of term.items) mentions(item, false, ctx, seen, errors);
  }
}

function checkTemplate(node, ctx, errors) {
  for (const part of node.parts) {
    if (typeof part !== 'string') mentions(part, part.kind === 'Var', ctx, new Set(), errors);
  }
}

function walkTerm(term, ctx, errors) {
  if (!term || typeof term !== 'object') return;
  switch (term.kind) {
    case 'Template':
      checkTemplate(term, ctx, errors);
      for (const part of term.parts) if (typeof part !== 'string') walkTerm(part, ctx, errors);
      break;
    case 'Ref':
      walkTerm(term.head, ctx, errors);
      for (const seg of term.path) walkTerm(seg, ctx, errors);
      break;
    case 'Call':
      for (const arg of term.args) walkTerm(arg, ctx, errors);
      break;
    case 'ArrayTerm':
    case 'SetTerm':
      for (const item of term.items) walkTerm(item, ctx, errors);
      break;
    case 'ObjectTerm':
      for (const [k, v] of term.entries) {
        walkTerm(k, ctx, errors);
        walkTerm(v, ctx, errors);
      }
      break;
    case 'ArrayCompr':
    case 'SetCompr': {
      const head = { scope: producedInBody(term.body, ctx.scope), pending: ctx.pending, same: ctx.same };
      walkTerm(term.term, head, errors);
      walkBody(term.body, ctx, errors);
      break;
    }
    case 'ObjectCompr': {
      const head = { scope: producedInBody(term.body, ctx.scope), pending: ctx.pending, same: ctx.same };
      walkTerm(term.key, head, errors);
      walkTerm(term.value, head, errors);
      walkBody(term.body, ctx, errors);
      break;
    }
    default:
      break;
  }
}

function walkBody(body, ctx, errors) {
  const assigns = assignsInBody(body);
  const perLiteral = body.map(producedInLiteral);
  body.forEach((lit, index) => {
    const pending = new Set(ctx.pending);
    for (const a of assigns) if (a.index >= index) pending.add(a.name);
    // What the other literals bind is the scope; what this one alone binds is not yet bound for its template.
    const scope = new Set(ctx.scope);
    perLiteral.forEach((produced, j) => {
      if (j !== index) for (const v of produced) scope.add(v);
    });
    const same = new Set([...ctx.same, ...perLiteral[index]].filter((v) => !scope.has(v)));
    const here = { scope, pending, same };
    for (const m of lit.with ?? []) walkTerm(m.value, here, errors);
    if (lit.kind === 'Expr') walkTerm(lit.term, here, errors);
    else if (lit.kind === 'SomeIn') {
      walkTerm(lit.domain, here, errors);
      if (lit.key) walkTerm(lit.key, here, errors);
      walkTerm(lit.value, here, errors);
    } else if (lit.kind === 'Every') {
      walkTerm(lit.domain, here, errors);
      const vars = [];
      if (lit.key) patternVars(lit.key, vars);
      patternVars(lit.value, vars);
      const inner = { scope: new Set([...here.scope, ...vars]), pending, same: here.same };
      walkBody(lit.body, inner, errors);
    } else if (lit.kind === 'And' || lit.kind === 'Or') {
      walkBody(lit.left, here, errors);
      walkBody(lit.right, here, errors);
    }
  });
}

function walkRule(rule, errors) {
  const initial = [];
  if (rule.args) for (const a of rule.args) patternVars(a, initial);
  const head = { scope: producedInBody(rule.body, initial), pending: new Set(), same: new Set() };
  if (rule.args) for (const a of rule.args) walkTerm(a, head, errors);
  for (const seg of rule.ref.path) walkTerm(seg, head, errors);
  if (rule.key) walkTerm(rule.key, head, errors);
  if (rule.value) walkTerm(rule.value, head, errors);
  walkBody(rule.body, { scope: new Set(initial), pending: new Set(), same: new Set() }, errors);
  if (rule.else) walkRule(rule.else, errors);
}

/** The template variable errors of a compiled program, in OPA's order: modules in file-name order, query last. */
export function templateErrors(program) {
  const errors = [];
  const ordered = program.modules
    .map((mod, i) => [mod, `module-${i}.rego`])
    .sort((a, b) => (a[1] < b[1] ? -1 : 1))
    .map(([mod]) => mod);
  for (const mod of ordered) for (const rule of mod.rules) walkRule(rule, errors);
  const ctx = { scope: new Set(), pending: new Set(), same: new Set() };
  walkBody(program.query, ctx, errors);
  return errors;
}
