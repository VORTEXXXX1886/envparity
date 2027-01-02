#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { relative, resolve, sep } from 'node:path';
import { check, addMissing, findExample, loadConfig, addIgnores } from '../src/index.js';
import { aiSettings, describe } from '../src/ai.js';
import { runTui, clean } from '../src/tui.js';

const HELP = `Usage: envparity [options] [paths...]

Report environment variables that code reads but .env.example does not list.

Options:
  -e, --example <file>  Example file (default: .env.example, .env.sample or .env.template)
  -i, --ignore <name>   Ignore a name; * is a wildcard; repeatable
  -x, --exclude <path>  Skip a folder or file; * is a wildcard; repeatable
  -r, --reader <name>   Also treat name('VAR') as a read; repeatable
  -s, --strict          Also fail on documented but unused variables
  -t, --tui             Review results interactively
      --fix             Append missing names to the example file
      --ai-docs         With --fix, add an AI-written comment above each name
                        (sends redacted code snippets; needs ANTHROPIC_API_KEY)
      --json            Print JSON
      --github          Print GitHub Actions annotations
  -h, --help            Show this help
  -v, --version         Show version

Defaults can be set in envparity.json.
Exit codes: 0 ok, 1 problems found, 2 usage or runtime error`;

const property = (text) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
  .replace(/:/g, '%3A').replace(/,/g, '%2C');

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      example: { type: 'string', short: 'e' },
      ignore: { type: 'string', short: 'i', multiple: true },
      exclude: { type: 'string', short: 'x', multiple: true },
      reader: { type: 'string', short: 'r', multiple: true },
      strict: { type: 'boolean', short: 's' },
      tui: { type: 'boolean', short: 't' },
      fix: { type: 'boolean' },
      'ai-docs': { type: 'boolean' },
      json: { type: 'boolean' },
      github: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });

  if (values.help) return console.log(HELP);
  if (values.version) {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return console.log(pkg.version);
  }
  if (values.tui && (values.json || values.github || values.fix)) {
    throw new Error('--tui cannot be combined with --fix, --json or --github');
  }

  if (values['ai-docs'] && !values.fix) throw new Error('--ai-docs only works together with --fix');

  const cwd = process.cwd();
  const explicit = values.example ?? loadConfig(cwd).example;
  const example = explicit ?? findExample(cwd);
  const strict = values.strict ?? loadConfig(cwd).strict ?? false;

  // Reloaded on every call so the TUI sees its own edits to envparity.json.
  const load = () => {
    const config = loadConfig(cwd);
    const result = check({
      cwd,
      example,
      paths: positionals.length ? positionals : config.paths ?? ['.'],
      ignore: [...(config.ignore ?? []), ...(values.ignore ?? [])],
      exclude: [...(config.exclude ?? []), ...(values.exclude ?? [])],
      readers: [...(config.readers ?? []), ...(values.reader ?? [])],
    });
    // Passing when nothing was checked would give false confidence in CI.
    if (result.files === 0) throw new Error('no supported source files found');
    return result;
  };
  const requireExample = (result) => {
    if (explicit && !result.exampleExists && !values.fix) throw new Error(`${example} not found`);
  };

  const result = load();
  requireExample(result);

  if (values.tui) {
    await runTui({
      example,
      load,
      add: (names) => addMissing(load(), names),
      ignore: (names) => addIgnores(cwd, names),
    });
    const after = load();
    process.exitCode = after.missing.length || (strict && after.unused.length) ? 1 : 0;
    return undefined;
  }

  let comments;
  if (values['ai-docs'] && result.missing.length) {
    // Checked before writing, so a setup mistake leaves the file untouched.
    const settings = aiSettings();
    // stderr keeps --json output clean.
    console.error(`Sending redacted code snippets for ${result.missing.length} name(s) to ${settings.host}`);
    const described = await describe(result.missing, { cwd, settings });
    comments = described.comments;
    if (described.error) console.error(`warning: some comments were not generated: ${clean(described.error)}`);
  }
  const fixed = values.fix ? addMissing(result, undefined, comments) : 0;
  const missing = values.fix ? [] : result.missing;
  const failed = missing.length > 0 || (strict && result.unused.length > 0);
  process.exitCode = failed ? 1 : 0;

  if (values.json) {
    return console.log(JSON.stringify(
      { ok: !failed, files: result.files, skipped: result.skipped, fixed, missing, unused: result.unused },
      null,
      2,
    ));
  }

  if (values.github) {
    // GitHub resolves annotation paths from the repository root, not the working directory.
    // Resolve links on both sides (macOS /var is one) or the relative path climbs out.
    const root = realpathSync(process.env.GITHUB_WORKSPACE || cwd);
    const base = realpathSync(cwd);
    const annotate = (file, line, message) => {
      const path = relative(root, resolve(base, file)).split(sep).join('/');
      console.log(`::error file=${property(path)}${line ? `,line=${line}` : ''}::${clean(message)}`);
    };
    // One per variable: GitHub shows only a few annotations for each step.
    for (const { name, locations } of missing) {
      const [, file, line] = locations[0].match(/^(.*):(\d+)$/s);
      annotate(file, line, `${name} is not listed in ${example}`);
    }
    if (strict) {
      for (const name of result.unused) annotate(example, null, `${name} is listed but never read`);
    }
  }

  if (!result.exampleExists && !fixed) console.log(`warning: ${example} not found (run again with --fix to create it)`);
  for (const file of result.skipped) console.log(`warning: skipped ${clean(file)} (over 1 MiB or minified)`);
  if (fixed) console.log(`Added ${fixed} name(s) to ${example}`);
  if (missing.length) {
    console.log(`Missing from ${example}:`);
    for (const { name, locations } of missing) {
      const extra = locations.length > 1 ? ` (+${locations.length - 1} more)` : '';
      console.log(`  ${name}  ${clean(locations[0])}${extra}`);
    }
  }
  if (result.unused.length) {
    console.log(`Listed in ${example} but never read:`);
    for (const name of result.unused) console.log(`  ${clean(name)}`);
  }
  if (!missing.length && !result.unused.length && !fixed) {
    console.log(`OK: ${result.files} file(s) checked`);
  }
  return undefined;
}

try {
  await main();
} catch (error) {
  console.error(`envparity: ${error.message}`);
  process.exitCode = 2;
}
