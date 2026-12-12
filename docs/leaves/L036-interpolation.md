# L036-interpolation

Template strings `$"…{expr}…"` and `` $`…` `` (DESIGN.md "Leaves").

- The `$` lexeme (`src/lang/interpolation/scan.js`) scans a whole template into one token: literal string parts
  and expression sources, braces nested and braces in strings, raw strings, nested templates and comments
  passed over. `\{` is a literal brace in both forms; the quoted form takes the string escapes besides and no
  literal newline, the raw form nothing else.
- The syntax entry parses each expression source as the one literal it may be — `=`, `:=`, `not`, `some` and
  `every` are refused there, as OPA's parser refuses them — and builds the `Template` node, `with` modifiers
  kept on the part.
- A part's value is its text: a string as itself, any other value in its Rego text, an undefined part
  `<undefined>`. A template is therefore always defined.
- `internal.template_string` joins an array of scalars the same way; a collection element is OPA's
  `eval_internal_error: illegal argument type: …`.
- A variable a part mentions is captured from around the template (`src/lang/interpolation/check.js`): bound
  nowhere there it is `var x is undeclared`, with its `:=` at or below the template `var x referenced above`,
  and bound only by the template's own literal `var x is unsafe`. A part that is one variable alone is a plain
  use for the unsafe-variable check.
- A template in a function's argument pattern is judged after the body has bound its variables: the pattern
  takes a fresh variable and the body ends by unifying it with the template.
