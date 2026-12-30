#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { check, addMissing } from '../src/index.js';

const HELP = `Usage: envparity [options] [paths...]

Report environment variables that code reads but .env.example does not list.

Options:
  -e, --example <file>  Example file (default: .env.example)
  -i, --ignore <name>   Ignore a name; * is a wildcard; repeatable
  -s, --strict          Also fail on documented but unused variables
      --fix             Append missing names to the example file
      --json            Print JSON
  -h, --help            Show this help
  -v, --version         Show version

Exit codes: 0 ok, 1 problems found, 2 usage or runtime error`;

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      example: { type: 'string', short: 'e' },
      ignore: { type: 'string', short: 'i', multiple: true, default: [] },
      strict: { type: 'boolean', short: 's', default: false },
      fix: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
      version: { type: 'boolean', short: 'v', default: false },
    },
  });

  if (values.help) return console.log(HELP);
  if (values.version) {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return console.log(pkg.version);
  }

  const example = values.example ?? '.env.example';
  const result = check({
    paths: positionals.length ? positionals : ['.'],
    example,
    ignore: values.ignore,
  });
  // Passing when nothing was checked would give false confidence in CI.
  if (result.files === 0) throw new Error('no supported source files found');
  if (values.example && !result.exampleExists && !values.fix) throw new Error(`${example} not found`);

  const fixed = values.fix ? addMissing(result) : 0;
  const missing = fixed ? [] : result.missing;
  const failed = missing.length > 0 || (values.strict && result.unused.length > 0);
  process.exitCode = failed ? 1 : 0;

  if (values.json) {
    return console.log(JSON.stringify(
      { ok: !failed, files: result.files, skipped: result.skipped, fixed, missing, unused: result.unused },
      null,
      2,
    ));
  }

  if (!result.exampleExists && !fixed) console.log(`warning: ${example} not found`);
  for (const file of result.skipped) console.log(`warning: skipped ${file} (over 1 MiB)`);
  if (fixed) console.log(`Added ${fixed} name(s) to ${example}`);
  if (missing.length) {
    console.log(`Missing from ${example}:`);
    for (const { name, locations } of missing) {
      const extra = locations.length > 1 ? ` (+${locations.length - 1} more)` : '';
      console.log(`  ${name}  ${locations[0]}${extra}`);
    }
  }
  if (result.unused.length) {
    console.log(`Listed in ${example} but never read:`);
    for (const name of result.unused) console.log(`  ${name}`);
  }
  if (!missing.length && !result.unused.length && !fixed) {
    console.log(`OK: ${result.files} file(s) checked`);
  }
}

try {
  main();
} catch (error) {
  console.error(`envparity: ${error.message}`);
  process.exitCode = 2;
}
