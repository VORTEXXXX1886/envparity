import { existsSync, lstatSync, readFileSync, appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { scanPaths, findInSource } from './scan.js';

export { scanPaths, findInSource };
export { loadConfig, addIgnores, CONFIG_FILE } from './config.js';

const EXAMPLE_NAMES = ['.env.example', '.env.sample', '.env.template'];

export function findExample(cwd) {
  return EXAMPLE_NAMES.find((name) => existsSync(resolve(cwd, name))) ?? EXAMPLE_NAMES[0];
}

// Provided by shells, runtimes and CI, so projects do not normally document them.
export const BUILTIN_IGNORES = [
  'NODE_ENV', 'PATH', 'HOME', 'PWD', 'USER', 'SHELL', 'TERM', 'TMPDIR', 'CI',
  'HOSTNAME', 'NO_COLOR', 'FORCE_COLOR', 'APPDATA', 'USERPROFILE', 'npm_*', 'GITHUB_*', 'RUNNER_*',
];

function analyseExample(text) {
  const names = new Set();
  let quote = null; // open multi-line value
  for (const line of text.replace(/^\uFEFF/, '').split('\n')) {
    if (quote) {
      if (line.includes(quote)) quote = null;
      continue;
    }
    // A commented-out assignment still documents an optional variable.
    const match = line.match(/^\s*(#\s*)?(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)(?:\s*=|(:)\s)(.*)/s);
    // `# Note: text` is prose, so the colon form only counts when uncommented.
    if (!match || (match[1] && match[3])) continue;
    names.add(match[2]);
    const value = match[4].trim();
    if (!match[1] && /^["'`]/.test(value) && !value.slice(1).includes(value[0])) quote = value[0];
  }
  return { names, unterminated: quote !== null };
}

export function parseExample(text) {
  return analyseExample(text).names;
}

function readExample(path) {
  const buffer = readFileSync(path);
  const bom = buffer.subarray(0, 2).toString('hex');
  if (bom === 'fffe' || bom === 'feff') {
    throw new Error(`${path} is UTF-16; save it as UTF-8`);
  }
  return buffer.toString('utf8');
}

function toMatcher(patterns) {
  const regexes = patterns.map(
    (p) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`),
  );
  return (name) => regexes.some((r) => r.test(name));
}

export function check({ paths = ['.'], example, ignore = [], exclude = [], readers = [], cwd = process.cwd() } = {}) {
  example ??= findExample(cwd);
  const examplePath = resolve(cwd, example);
  const exampleExists = existsSync(examplePath);
  const documented = exampleExists ? parseExample(readExample(examplePath)) : new Set();

  const roots = paths.map((p) => resolve(cwd, p));
  for (const root of roots) {
    if (!existsSync(root)) throw new Error(`path not found: ${root}`);
  }
  const { usages, files, skipped } = scanPaths(roots, cwd, exclude, readers);
  const ignored = toMatcher(ignore);
  const builtin = toMatcher(BUILTIN_IGNORES);

  const missing = [...usages.keys()]
    .filter((n) => !documented.has(n) && !builtin(n) && !ignored(n))
    .sort()
    .map((name) => ({ name, locations: [...usages.get(name)].sort() }));
  const unused = [...documented].filter((n) => !usages.has(n) && !ignored(n)).sort();

  return { files, skipped, exampleExists, examplePath, missing, unused };
}

export function addMissing(result, only, comments) {
  const wanted = only ? result.missing.filter((m) => only.includes(m.name)) : result.missing;
  if (wanted.length === 0) return 0;
  // A dangling link would make the append create a file somewhere unexpected.
  if (!result.exampleExists && lstatSync(result.examplePath, { throwIfNoEntry: false })) {
    throw new Error(`${result.examplePath} is a broken symlink`);
  }
  const current = result.exampleExists ? readExample(result.examplePath) : '';
  if (analyseExample(current).unterminated) {
    throw new Error(`${result.examplePath} has an unterminated quote; fix it first`);
  }
  const eol = current.includes('\r\n') ? '\r\n' : '\n';
  const lead = current && !current.endsWith('\n') ? eol : '';
  // Names only: real values must never be copied into a committed file.
  appendFileSync(result.examplePath, lead + wanted.map((m) => {
    const comment = comments?.get(m.name);
    return `${comment ? `# ${comment}${eol}` : ''}${m.name}=${eol}`;
  }).join(''));
  return wanted.length;
}
