// Cases found by running envparity on public projects.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findInSource, scanPaths } from '../src/scan.js';

const names = (source, ext, readers) => findInSource(source, ext, readers).map((f) => f.name);

test('reads inside ERB tags count, markup and ERB comments do not', () => {
  const source = '<p>ENV["TEXT"]</p>\n<%# ENV["NOTE"] %>\n<%% ENV["LITERAL"] %>\n"<%= ENV[\'APP_ID\'] %>"\n<% if ENV.fetch("FLAG") %>';
  assert.deepEqual(findInSource(source, '.erb'), [{ name: 'APP_ID', line: 4 }, { name: 'FLAG', line: 5 }]);
  assert.deepEqual(names('task :a do\n  ENV["FROM_RAKE"]\nend\n', '.rake'), ['FROM_RAKE']);
});

test('a literal prefix of a built-up name is not a variable', () => {
  assert.deepEqual(names('os.Getenv("TEST_" + dialect)', '.go'), []);
  assert.deepEqual(names('os.getenv("A_" + x)\nos.getenv("B_" f"{x}")\nos.getenv("C_{}".format(x))', '.py'), []);
  assert.deepEqual(names('ENV.fetch("D_" + x)', '.rb'), []);
  assert.deepEqual(names('os.getenv("KEPT", "x") + "y"', '.py'), ['KEPT']);
});

test('listed helper functions count as reads', () => {
  const source = "env('ONE'); cfg.env('TWO', 1); myenv('NO'); env('PRE_' + x); // env('COMMENT')";
  assert.deepEqual(names(source, '.ts'), []);
  assert.deepEqual(names(source, '.ts', ['env']), ['ONE', 'TWO']);
  assert.deepEqual(names('common.GetEnvOrDefault("PORT", 1)', '.go', ['GetEnvOrDefault']), ['PORT']);
  assert.deepEqual(names('$env("A"); cfg.get("B"); cfgxget("C")', '.js', ['$env', 'cfg.get']), ['A', 'B']);
  assert.throws(() => findInSource('x', '.js', ['a(']), /invalid reader/);
});

test('minified JavaScript is skipped and reported', () => {
  const dir = mkdtempSync(join(tmpdir(), 'envparity-'));
  try {
    writeFileSync(join(dir, 'bundle.js'), `process.env.VENDOR;${'a=1;'.repeat(3000)}`);
    writeFileSync(join(dir, 'app.js'), 'process.env.MINE;\n');
    const result = scanPaths([dir], dir);
    assert.deepEqual([...result.usages.keys()], ['MINE']);
    assert.deepEqual(result.skipped, ['bundle.js']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
