import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { lex, blankLineComments } from './lex.js';

const NAME = '([A-Za-z_][A-Za-z0-9_]*)';
const QUOTED = `["'\`]${NAME}["'\`]`;
const re = (source) => new RegExp(source, 'g');

// Allows `process.env!`, `(process.env as any)` and `process.env as Env)`.
const ENV = '\\b(process\\.env|import\\.meta\\.env|Bun\\.env)(?:!|\\s+as\\s+[\\w.]+\\s*\\))?';

const JS = [
  re(`${ENV}\\s*(?:\\?\\.|\\.)\\s*${NAME}`),
  re(`${ENV}\\s*(?:\\?\\.)?\\[\\s*${QUOTED}\\s*\\]`),
  re(`\\b(Deno\\.env)\\.get\\(\\s*${QUOTED}`),
];
const PY = [
  re(`\\benviron\\[\\s*${QUOTED}\\s*\\]`),
  re(`\\benviron\\.(?:get|pop|setdefault)\\(\\s*${QUOTED}`),
  re(`\\bgetenv\\(\\s*${QUOTED}`),
  re(`${QUOTED}\\s+(?:not\\s+)?in\\s+(?:os\\.)?environ\\b`),
];
const GO = [re(`\\b(?:os\\.(?:Getenv|LookupEnv)|syscall\\.Getenv)\\(\\s*${QUOTED}`)];
const RUBY = [
  re(`\\bENV\\[\\s*${QUOTED}\\s*\\]`),
  re(`\\bENV\\.(?:fetch|key\\?|has_key\\?|include\\?)(?:\\(\\s*|\\s+)${QUOTED}`),
];

const LANGS = { js: JS, py: PY, go: GO, rb: RUBY };
const EXTENSIONS = {
  '.js': 'js', '.jsx': 'js', '.mjs': 'js', '.cjs': 'js',
  '.ts': 'js', '.tsx': 'js', '.mts': 'js', '.cts': 'js',
  '.vue': 'js', '.svelte': 'js', '.astro': 'js',
  '.py': 'py', '.go': 'go', '.rb': 'rb', '.rake': 'rb', '.erb': 'rb',
};

// Injected by Vite, but only on import.meta.env.
const VITE_BUILTINS = new Set(['MODE', 'DEV', 'PROD', 'SSR', 'BASE_URL']);
const PROTOTYPE = new Set(['hasOwnProperty', 'toString', 'valueOf']);

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.venv', 'venv', '__pycache__', '.next', '.nuxt', '.svelte-kit',
]);
// These are ordinary source folder names too, so skip them only where build output lives.
const OUTPUT_DIRS = new Set(['dist', 'build', 'out', 'coverage', 'vendor', 'target']);
const MANIFESTS = ['package.json', 'pyproject.toml', 'setup.py', 'go.mod', 'Gemfile', 'Cargo.toml'];

// Larger files are almost always generated bundles.
const MAX_BYTES = 1024 * 1024;

/** Index of the last entry in the sorted array that is <= value, or -1. */
function lastAtOrBefore(sorted, value, key = (x) => x) {
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (key(sorted[mid]) <= value) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi;
}

// A comment naming variables that are read dynamically, e.g. `process.env[key]`.
const DECLARE = /(?:\/\/|#|\/\*+|<!--|^[ \t]*\*)[ \t]*envparity-reads[ \t:]+([A-Za-z_][A-Za-z0-9_]*(?:(?:[ \t]*,[ \t]*|[ \t]+)[A-Za-z_][A-Za-z0-9_]*)*)/gm;

/** Reads of the form `const { A, B: b = 'x' }: Env = process.env`. */
function* destructured(source, code, inString) {
  // The optional type annotation may contain commas and braces, but not a new statement.
  const tail = /\}\s*(?::(?:(?!\b(?:const|let|var)\b)[^=;]){0,300}?)?=\s*(?:\(\s*)?(?:process\.env|import\.meta\.env|Bun\.env)\b(?!\s*[.[])/g;
  for (const match of code.matchAll(tail)) {
    if (inString(match.index)) continue;
    const commas = [];
    let depth = 0;
    let open = -1;
    for (let i = match.index - 1; i >= 0; i -= 1) {
      if (inString(i)) continue;
      const c = code[i];
      if (c === '}' || c === ']' || c === ')') depth += 1;
      else if (c === '{' || c === '[' || c === '(') {
        if (depth === 0) {
          open = i;
          break;
        }
        depth -= 1;
      } else if (c === ',' && depth === 0) commas.push(i);
    }
    if (open === -1) continue;
    const bounds = [open, ...commas.reverse(), match.index];
    for (let k = 0; k < bounds.length - 1; k += 1) {
      const from = bounds[k] + 1;
      // Comments are blanked in `code`, so find the key there and read it from `source`.
      const lead = source.slice(from, bounds[k + 1])
        .match(/^(?:\s|\/\/.*\n|\/\*[\s\S]*?\*\/)*/)[0].length;
      const key = source.slice(from + lead, bounds[k + 1])
        .match(/^["']?([A-Za-z_][A-Za-z0-9_]*)["']?\s*(?:[:=]|\/[/*]|$)/);
      if (key) yield { name: key[1], index: from + lead };
    }
  }
}

/** Keep only the Ruby inside `<% %>` tags, at the same offsets. */
function erbCode(source) {
  const out = source.replace(/[^\r\n]/g, ' ').split('');
  // indexOf rather than a regex: many unclosed tags would otherwise rescan the file.
  for (let open = source.indexOf('<%'); open !== -1;) {
    const close = source.indexOf('%>', open + 2);
    if (close === -1) break;
    // `<%#` is a comment and `<%%` prints a literal tag.
    if (source[open + 2] !== '#' && source[open + 2] !== '%') {
      for (let i = open + 2; i < close; i += 1) out[i] = source[i];
    }
    open = source.indexOf('<%', close + 2);
  }
  return out.join('');
}

// A literal that is only the start of a longer name, as in `getenv("APP_" + name)`.
const JOINED = /^\s*(?:\+|\.format\()/;
// Python also joins adjacent literals.
const PY_ADJACENT = /^[ \t]*[rRfF]{0,2}["']/;

const FUNCTION_NAME = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;

/** Matches calls such as `env('NAME')` to the project's own helper functions. */
function readerPattern(readers) {
  if (!readers.length) return null;
  const names = readers.map((name) => {
    if (!FUNCTION_NAME.test(name)) throw new Error(`invalid reader "${name}": use a function name such as env`);
    return name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  });
  return re(`(?<![\\w$])(?:${names.join('|')})\\(\\s*${QUOTED}(?=\\s*[,)])`);
}

export function findInSource(source, ext, readers = []) {
  const lang = EXTENSIONS[ext];
  if (!lang) return [];

  // Some .js files hold JSX. Tags inside ordinary string literals do not count.
  const markup = ['.jsx', '.tsx', '.vue', '.svelte', '.astro'].includes(ext)
    || (['.js', '.mjs', '.cjs'].includes(ext) && /<\/[A-Za-z>]|<[A-Za-z][^<>\n]*\/>/.test(
      source.replace(/(["'`])(?<=(?:[=(,:[+?]|\breturn)\s*["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, '""'),
    ));
  const { code, strings } = markup || lang === 'rb'
    ? blankLineComments(ext === '.erb' ? erbCode(source) : source, lang)
    : lex(source, lang);
  const starts = [0];
  for (let i = source.indexOf('\n'); i !== -1; i = source.indexOf('\n', i + 1)) starts.push(i + 1);
  const lines = source.split('\n');
  const ignored = new Set();
  lines.forEach((line, i) => {
    if (line.includes('envparity-ignore')) ignored.add(i);
  });

  const inString = (index) => {
    const i = lastAtOrBefore(strings, index, (range) => range[0]);
    return i >= 0 && index < strings[i][1];
  };

  const found = [];
  const add = (name, index) => {
    const line = lastAtOrBefore(starts, index);
    if (!ignored.has(line)) found.push({ name, line: line + 1 });
  };

  for (const match of source.matchAll(DECLARE)) {
    // The same text inside a string literal is data, not a declaration.
    if (inString(match.index)) continue;
    for (const name of match[1].split(/[\s,]+/)) add(name, match.index);
  }

  const custom = readerPattern(readers);
  for (const pattern of custom ? [...LANGS[lang], custom] : LANGS[lang]) {
    for (const match of code.matchAll(pattern)) {
      if (inString(match.index)) continue;
      const name = match.at(-1);
      if (/["'`]$/.test(match[0])) {
        const end = match.index + match[0].length;
        const rest = code.slice(end, end + 20);
        if (JOINED.test(rest) || (lang === 'py' && PY_ADJACENT.test(rest))) continue;
      }
      if (match[1] === 'import.meta.env' && VITE_BUILTINS.has(name)) continue;
      if (lang === 'js') {
        if (PROTOTYPE.has(name)) continue;
        // Writes and deletes are not reads of configuration.
        const after = code.slice(match.index + match[0].length, match.index + match[0].length + 20);
        const before = code.slice(Math.max(0, match.index - 10), match.index);
        if (/^\s*=(?![=>])/.test(after) || /\bdelete\s+$/.test(before)) continue;
      }
      if (lang === 'py' && /^\s*=(?!=)/.test(code.slice(match.index + match[0].length, match.index + match[0].length + 20))) {
        continue;
      }
      add(name, match.index);
    }
  }

  if (lang === 'js') {
    for (const { name, index } of destructured(source, code, inString)) add(name, index);
  }

  return found;
}

/**
 * `*` and `?` are wildcards. A pattern without `/` matches any folder or file
 * name; a leading `/` anchors it to the current directory.
 */
export function excluder(patterns) {
  const rules = patterns.map((pattern) => {
    let path = pattern.replace(/\\/g, '/').replace(/^\.\//, '').replace(/(?<!\/)\/+(\*+)?$/, '');
    const anyDepth = path.startsWith('**/');
    path = path.replace(/^(\*\*\/)+/, '');
    const anchored = path.startsWith('/') || (!anyDepth && path.includes('/'));
    const body = path.replace(/^\//, '').replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*+/g, '.*').replace(/\?/g, '[^/]');
    return new RegExp(`${anchored ? '^' : '(?:^|/)'}${body}(?:/|$)`);
  });
  return (path) => rules.some((rule) => rule.test(path));
}

function* walk(path, seen, skip) {
  const real = realpathSync(path);
  if (seen.has(real)) return;
  seen.add(real);
  if (statSync(real).isFile()) {
    yield path;
    return;
  }
  const isProject = MANIFESTS.some((name) => existsSync(join(path, name)));
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    if (isProject && OUTPUT_DIRS.has(entry.name) && !entry.isFile()) continue;
    const child = join(path, entry.name);
    if (skip(child)) continue;
    if (entry.isSymbolicLink()) {
      try {
        statSync(child);
      } catch {
        continue; // dangling link
      }
    }
    yield* walk(child, seen, skip);
  }
}

// Minified bundles are third-party code, whatever their size.
function isMinified(source, ext) {
  return ['.js', '.mjs', '.cjs'].includes(ext)
    && source.length > 5000 && source.length / source.split('\n').length > 500;
}

export function scanPaths(paths, cwd, exclude = [], readers = []) {
  // Checked up front so a bad name is reported even when no file is read.
  readerPattern(readers);
  const usages = new Map();
  const skipped = [];
  const seen = new Set();
  const show = (file) => relative(cwd, file).split(sep).join('/');
  const excluded = excluder(exclude);
  const skip = (file) => excluded(show(file));
  let files = 0;
  for (const root of paths) {
    for (const file of walk(root, seen, skip)) {
      const ext = extname(file);
      if (!EXTENSIONS[ext]) continue;
      if (statSync(file).size > MAX_BYTES) {
        skipped.push(show(file));
        continue;
      }
      const source = readFileSync(file, 'utf8');
      if (isMinified(source, ext)) {
        skipped.push(show(file));
        continue;
      }
      files += 1;
      for (const { name, line } of findInSource(source, ext, readers)) {
        if (!usages.has(name)) usages.set(name, new Set());
        usages.get(name).add(`${show(file)}:${line}`);
      }
    }
  }
  return { usages, files, skipped };
}
