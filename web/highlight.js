// highlight.js — small syntax colouring for code blocks, in pi's own code colours.
// One left-to-right pass per block. The text never changes: tokens are escaped, then wrapped.

const words = (list) => new Set(list.split(" "));

const C_LIKE = words(
  "abstract as async await break case catch class const continue default defer delete do else enum export extends extern " +
    "final finally fn for from func function go guard if impl implements import in instanceof interface internal is let " +
    "loop match mod mut namespace new nil null nullptr of override package private protected pub public range readonly " +
    "return self static struct super switch template this throw throws trait try type typedef typeof undefined union " +
    "unsafe use using val var virtual void when where while with yield true false bool boolean char double float int " +
    "long short string unsigned"
);
const PYTHON = words(
  "and as assert async await break case class continue def del elif else except False finally for from global if import " +
    "in is lambda match None nonlocal not or pass raise return self True try while with yield"
);
const SHELL = words("case do done elif else esac export fi for function if in local return select set then until while");
const RUBY = words(
  "begin break case class def do else elsif end ensure false for if in module next nil not or and redo rescue retry " +
    "return self super then true undef unless until when while yield require"
);
const CONFIG = words("true false null yes no on off");
const SQL = words(
  "add all alter and as asc between by case check column constraint create cross default delete desc distinct drop else " +
    "end exists foreign from full group having in index inner insert into is join key left like limit not null offset on " +
    "or order outer primary references right select set table then union unique update values view when where with"
);

const SLASH = String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`;
const HASH = String.raw`(?<![^\s;(])#[^\n]*`;
const DASHES = String.raw`--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`;
const QUOTES = String.raw`"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?`;
const TRIPLE = String.raw`"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)`;
const TICKS = String.raw`\x60(?:\\[\s\S]|[^\\\x60])*\x60?`;
const NUMBER = String.raw`(?<![\w$])(?:0[xob][\da-f_]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)`;
const WORD = String.raw`[A-Za-z_$][\w$]*`;
const SHELL_VAR = String.raw`\$(?:\{[^}\n]*\}|[\w@#?*!-]+)`;

const language = (comment, string, keywords, extra = "") => ({
  keywords,
  pattern: new RegExp(`(${comment})|(${string})|(${NUMBER})|${extra ? `(${extra})` : "(?!)()"}|(${WORD})`, "gi"),
});

const js = language(SLASH, `${QUOTES}|${TICKS}`, C_LIKE);
const c = language(SLASH, QUOTES, C_LIKE);
const python = language(HASH, `${TRIPLE}|${QUOTES}`, PYTHON);
const shell = language(HASH, String.raw`"(?:\\[\s\S]|[^"\\])*"?|'[^']*'?`, SHELL, SHELL_VAR);
const ruby = language(HASH, QUOTES, RUBY);
const config = language(HASH, QUOTES, CONFIG);
const sql = { ...language(DASHES, QUOTES, SQL), ignoreCase: true };
const json = { json: true, ...language(SLASH, QUOTES, CONFIG) };

const LANGUAGES = {
  js, jsx: js, mjs: js, cjs: js, ts: js, tsx: js, javascript: js, typescript: js,
  c, h: c, cpp: c, "c++": c, cc: c, cs: c, csharp: c, java: c, kotlin: c, kt: c, go: c, rust: c, rs: c, swift: c, php: c, dart: c, zig: c,
  css: c, scss: c,
  py: python, python,
  sh: shell, bash: shell, zsh: shell, shell, fish: shell, console: shell, dockerfile: shell, make: shell, makefile: shell,
  rb: ruby, ruby,
  yaml: config, yml: config, toml: config, ini: config, conf: config,
  sql, json, jsonc: json, json5: json,
};

const MAX_CHARS = 40000;

function diffLines(code, escape) {
  return code
    .split("\n")
    .map((line) => {
      const kind = /^(?:\+\+\+|---|@@|diff |index )/.test(line) ? "c" : line[0] === "+" ? "add" : line[0] === "-" ? "del" : "";
      return kind ? `<span class="t-${kind}">${escape(line)}</span>` : escape(line);
    })
    .join("\n");
}

export function highlight(lang, code, escape) {
  const name = String(lang || "").toLowerCase();
  if (code.length > MAX_CHARS) return escape(code);
  if (name === "diff" || name === "patch") return diffLines(code, escape);
  const spec = Object.hasOwn(LANGUAGES, name) ? LANGUAGES[name] : null;
  if (!spec) return escape(code);

  let out = "";
  let at = 0;
  for (const match of code.matchAll(spec.pattern)) {
    const [text, comment, string, number, extra, word] = match;
    const end = match.index + text.length;
    let kind = "";
    if (comment !== undefined) kind = "c";
    else if (string !== undefined) kind = spec.json && /^\s*:/.test(code.slice(end, end + 8)) ? "k" : "s";
    else if (number !== undefined) kind = "n";
    else if (extra !== undefined) kind = "v";
    else if (word !== undefined) {
      if (spec.keywords.has(spec.ignoreCase ? word.toLowerCase() : word)) kind = "k";
      else if (code[end] === "(") kind = "f";
    }
    if (!kind) continue;
    out += `${escape(code.slice(at, match.index))}<span class="t-${kind}">${escape(text)}</span>`;
    at = end;
  }
  return out + escape(code.slice(at));
}
