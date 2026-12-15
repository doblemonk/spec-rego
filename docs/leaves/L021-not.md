# L021-not — Negation

`not expr` holds once, exactly when `expr` has no solution under the bindings
around it: undefined is true, `false` is true, and nothing the expression
would bind escapes the negation.

The explicit-body form `not { … }` and the grouped form `not (…)` read as a
body or a group only in a module that enables them (`import rego.v2`,
`import future.keywords.not`, or `import future.keywords`); those forms are
handed to the logic-ops reading registered under the `logic` table's `not`
key. Without the enabling import, `not {1, 2}` negates a set and `not (x)`
negates a parenthesised term, as the plain reading has them.
