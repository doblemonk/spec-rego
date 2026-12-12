// L019-virtual-docs: Virtual documents: a ref that stops above rules (a package as an object), variables in refs over
// the rule tree, dynamic dispatch. Its row is in DESIGN.md "Leaves".
//
// The evaluation core walks a ground ref into `data` itself, and a ref whose variable segment stands over a flat
// package of rules. A variable segment over a package of packages, over the root, or over a package with base data
// beside it is this leaf's: the variable ranges over every key of the node's document, the virtual children and the
// base document's keys together, in OPA's order, and the ref walks on into each child with its base document beside
// it, so a deeper segment still reads rules and base data merged. The extent hook is the document itself: an object
// of every child's document, a child with no document (an undefined rule, a function) left out, an empty package
// present as {}.

import { writtenKey } from '../compiler/modules.js';
import { CODES, regoError } from '../core/errors.js';
import { evaluate, intercept } from '../core/eval.js';
import { num } from '../core/number.js';
import { defineHook } from '../core/registry.js';
import { askRule } from '../core/rule-values.js';
import { compare, equal, isArray, isObject, keyOf, objectOf } from '../core/value.js';
import { baseStep, valueStep, walkWithStep } from './eval/lookup.js';
import { mergeDocs, ruleSetValue } from './eval/rules.js';

// The whole value of the rule set `rs`, or undefined. An object rule set's value holds its children's documents too
// (L010-partial-object's evaluator), so it is asked for directly and kept in the context's cache.
function ruleValue(rs, ctx) {
  if (rs.kind !== 'object') return ruleSetValue(rs, ctx);
  if (ctx.cache.has(rs)) return ctx.cache.get(rs);
  const value = askRule('object', 'value', rs, ctx);
  ctx.cache.set(rs, value);
  return value;
}

// The document the tree node `node` contributes: its rule set's value, or the extent of its children. A function
// contributes none.
function documentOf(node, ctx) {
  if (node.rules === null) return extent(node, ctx);
  return node.rules.kind === 'function' ? undefined : ruleValue(node.rules, ctx);
}

// The extent of `node`: an object of every child's document.
function extent(node, ctx) {
  const pairs = [];
  for (const child of node.children.values()) {
    const doc = documentOf(child, ctx);
    if (doc !== undefined) pairs.push([child.key, doc]);
  }
  return objectOf(pairs);
}

defineHook('extent', extent);

// The child of `node` at key `k`, with the base document under it.
const descend = (node, base, k) => [node.children.get(writtenKey(k)), base === undefined ? undefined : baseStep(base, k)];

// A ground segment into an object rule set: the value at that key alone, a child document of the same key beside it
// agreeing or conflicting, and a key the rule set leaves undefined looked for among the children and the base data.
function* walkObjectKey(node, base, path, idx, env) {
  for (const [k, e] of evaluate(path[idx], env)) {
    const hit = askRule('object', 'lookup', node.rules, k, e.ctx);
    const [child, baseChild] = descend(node, base, k);
    if (hit === undefined) {
      yield* walk(path, idx + 1, child, baseChild, e);
    } else {
      const doc = child !== undefined ? documentOf(child, e.ctx) : undefined;
      if (doc !== undefined && !equal(hit, doc)) throw regoError(CODES.evalConflict, 'object keys must be unique');
      yield* walkWithStep(hit, path, idx + 1, e, valueStep);
    }
  }
}

// A segment into a node holding rules: the rule set's value, and the rest of the ref walks into it as into any value.
function* walkRuleNode(node, base, path, idx, env) {
  const seg = path[idx];
  const unbound = seg.kind === 'Var' && !env.isBound(seg.name);
  if (node.rules.kind === 'object' && !unbound) {
    yield* walkObjectKey(node, base, path, idx, env);
    return;
  }
  const value = ruleValue(node.rules, env.ctx);
  if (value !== undefined) yield* walkWithStep(value, path, idx, env, valueStep);
}

// The keys a variable segment ranges over at `node`, with the child and the base document under each: the virtual
// children and the base document's keys together, in OPA's order.
function keysAt(node, base) {
  const byKey = new Map();
  for (const child of node.children.values()) {
    byKey.set(keyOf(child.key), { key: child.key, child, baseChild: undefined });
  }
  const basePairs = isObject(base) ? base.entries() : isArray(base) ? base.map((v, i) => [num(i), v]) : [];
  for (const [k, v] of basePairs) {
    const entry = byKey.get(keyOf(k));
    if (entry === undefined) byKey.set(keyOf(k), { key: k, child: undefined, baseChild: v });
    else entry.baseChild = v;
  }
  return [...byKey.values()].sort((a, b) => compare(a.key, b.key));
}

// Whether a `with` modifier replaced the document at or above `node` (core/eval.js records the paths in
// ctx.overrides): there the base document stands alone, and the rules under it are not read.
function shadowed(node, ctx) {
  return (ctx.overrides ?? []).some(
    (p) => p.length <= node.path.length && p.every((k, i) => equal(k, node.path[i])),
  );
}

// The [value, env] pairs of the ref `path` from `idx` on, at the tree node `node` (or none) with the base document
// `base` under the same path (or undefined).
function* walk(path, idx, node, base, env) {
  if (node !== undefined && shadowed(node, env.ctx)) {
    yield* walkWithStep(base, path, idx, env, baseStep);
    return;
  }
  if (node !== undefined && idx === path.length && node.rules === null) {
    yield [base !== undefined ? mergeDocs(base, node, env.ctx) : extent(node, env.ctx), env];
    return;
  }
  const hasVirtual = node !== undefined && (node.rules !== null || node.children.size > 0);
  if (!hasVirtual || node.rules?.kind === 'function') {
    // A function contributes no document; only base data under its path (a `with` replacement) can be read.
    yield* walkWithStep(base, path, idx, env, baseStep);
    return;
  }
  if (idx === path.length) {
    const value = ruleValue(node.rules, env.ctx);
    if (value !== undefined) yield [value, env];
    return;
  }
  if (node.rules !== null) {
    yield* walkRuleNode(node, base, path, idx, env);
    return;
  }
  const seg = path[idx];
  if (seg.kind === 'Var' && !env.isBound(seg.name)) {
    for (const { key, child, baseChild } of keysAt(node, base)) {
      yield* walk(path, idx + 1, child, baseChild, env.bind(seg.name, key));
    }
    return;
  }
  for (const [k, e] of evaluate(seg, env)) yield* walk(path, idx + 1, ...descend(node, base, k), e);
}

// A ref into `data` with a variable segment still unbound walks the rule tree here; every other ref is the
// evaluation core's, as before.
intercept('node', 'Ref', (ref, env, next) => {
  if (ref.head.kind !== 'Var' || ref.head.name !== 'data' || env.isBound('data')) return next();
  if (!ref.path.some((seg) => seg.kind === 'Var' && !env.isBound(seg.name))) return next();
  return walk(ref.path, 0, env.ctx.program.tree, env.ctx.data, env);
});
