// The template lexeme (DESIGN.md "Tokens"): a whole template string as one token, its parts literal strings
// and expression sources. `\{` is a literal brace in both forms; the quoted form takes the string escapes
// besides and no literal newline, the raw form nothing else and newlines as written.

import { CODES, regoError } from '../../core/errors.js';

const ESCAPES = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', '{': '{' };
const HEX4 = /^[0-9a-fA-F]{4}$/;

function fail(message) {
  throw regoError(CODES.parse, message);
}

// The character an escape stands for, the backslash already consumed.
function readEscape(s) {
  if (s.eof()) fail('non-terminated string');
  const ch = s.advance();
  if (ESCAPES[ch] !== undefined) return ESCAPES[ch];
  if (ch !== 'u') fail('illegal escape sequence');
  const hex = s.source.slice(s.pos, s.pos + 4);
  if (!HEX4.test(hex)) fail('illegal escape sequence');
  for (let i = 0; i < 4; i++) s.advance();
  return String.fromCharCode(parseInt(hex, 16));
}

function skipQuoted(s) {
  s.advance();
  for (;;) {
    if (s.eof()) fail('non-terminated string');
    const ch = s.advance();
    if (ch === '"') return;
    if (ch === '\n') fail('non-terminated string');
    if (ch === '\\') {
      if (s.eof()) fail('non-terminated string');
      s.advance();
    }
  }
}

function skipRaw(s) {
  s.advance();
  for (;;) {
    if (s.eof()) fail('non-terminated string');
    if (s.advance() === '`') return;
  }
}

function skipComment(s) {
  while (!s.eof() && s.peek() !== '\n' && s.peek() !== '\r') s.advance();
}

// An expression part's source, the opening brace consumed and the closing one consumed here: braces nest, and
// a brace in a string, a raw string, a nested template or a comment is no brace of the part.
function scanExpr(s) {
  const start = s.pos;
  let depth = 1;
  for (;;) {
    if (s.eof()) fail('non-terminated string');
    const ch = s.peek();
    if (ch === '"') skipQuoted(s);
    else if (ch === '`') skipRaw(s);
    else if (ch === '$' && (s.peek(1) === '"' || s.peek(1) === '`')) scanTemplate(s, false);
    else if (ch === '#') skipComment(s);
    else {
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          const source = s.source.slice(start, s.pos);
          s.advance();
          return source;
        }
      }
      s.advance();
    }
  }
}

// The literal text of a quoted template up to its closing quote or an expression's brace, which it leaves
// unconsumed: the quote, the brace, or, at the end of the source, a parse error.
function scanQuotedText(s, parts) {
  let lit = '';
  for (;;) {
    if (s.eof()) fail('non-terminated string');
    const ch = s.peek();
    if (ch === '"' || ch === '{') {
      parts.push(lit.toWellFormed());
      return ch;
    }
    if (ch === '\n') fail('non-terminated string');
    if (ch.charCodeAt(0) < 0x20 && ch !== '\r' && ch !== '\t') fail('invalid control character in string');
    if (ch === '\\') {
      s.advance();
      lit += readEscape(s);
    } else {
      lit += s.advance();
    }
  }
}

// The same for the raw form, where `\{` alone is an escape and the text is the source as written.
function scanRawText(s, parts) {
  let lit = '';
  let segStart = s.pos;
  for (;;) {
    if (s.eof()) fail('non-terminated string');
    const ch = s.peek();
    if (ch === '`' || ch === '{') {
      lit += s.source.slice(segStart, s.pos);
      parts.push(lit);
      return ch;
    }
    if (ch === '\\' && s.peek(1) === '{') {
      lit += `${s.source.slice(segStart, s.pos)}{`;
      s.advance();
      s.advance();
      segStart = s.pos;
    } else {
      s.advance();
    }
  }
}

export function scanTemplate(s, nl) {
  const { pos: start, line, col } = s;
  s.advance(); // $
  const multiline = s.advance() === '`';
  const parts = [];
  for (;;) {
    const end = multiline ? scanRawText(s, parts) : scanQuotedText(s, parts);
    s.advance(); // the closing quote, or the expression's opening brace
    if (end !== '{') break;
    parts.push({ expr: scanExpr(s) });
  }
  const text = s.source.slice(start, s.pos);
  return { type: 'template', value: { multiline, parts }, text, start, end: s.pos, line, col, nl };
}

