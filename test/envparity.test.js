import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { check, findInSource, parseExample } from '../src/index.js';

const CLI = fileURLToPath(new URL('../bin/envparity.js', import.meta.url));
const names = (src, ext) => findInSource(src, ext).map((u) => u.name).sort();

function project(files) {
  const dir = mkdtempSync(join(tmpdir(), 'envparity-'));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  return dir;
}
const run = (cwd, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });

test('JavaScript access forms', () => {
  const src = `process.env.A; process.env['B']; process.env?.C; import.meta.env.D; Deno.env.get("E");
const {
  F, G: g, H = 'x', // note
  ...rest
} = process.env;
process.env[dynamic]; myprocess.envX.NO;`;
  assert.deepEqual(names(src, '.ts'), ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
});

test('Python, Go and Ruby access forms', () => {
  assert.deepEqual(names(`os.environ["A"]\nos.environ.get('B', 1)\nos.getenv("C")`, '.py'), ['A', 'B', 'C']);
  assert.deepEqual(names('os.Getenv("A"); os.LookupEnv("B")', '.go'), ['A', 'B']);
  assert.deepEqual(names(`ENV['A']\nENV.fetch("B")`, '.rb'), ['A', 'B']);
});

test('line numbers and inline ignore', () => {
  assert.deepEqual(findInSource('x\n\nprocess.env.A\nprocess.env.B // envparity-ignore', '.js'), [{ name: 'A', line: 3 }]);
});

test('example parsing handles export, comments, BOM and CRLF', () => {
  assert.deepEqual([...parseExample('\uFEFFA=1\r\nexport B=\r\n# C=optional\r\n# prose\r\n')], ['A', 'B', 'C']);
});

test('check reports missing and unused, skips node_modules, supports wildcards', () => {
  const cwd = project({
    'src/a.js': 'process.env.USED; process.env.NEW; process.env.AWS_KEY; process.env.NODE_ENV',
    'node_modules/x/i.js': 'process.env.DEP',
    '.env.example': 'USED=\nSTALE=\n',
  });
  const result = check({ cwd, ignore: ['AWS_*'] });
  assert.deepEqual(result.missing.map((m) => m.name), ['NEW']);
  assert.deepEqual(result.unused, ['STALE']);
});

test('CLI exit codes, strict and json', () => {
  const cwd = project({ 'a.js': 'process.env.A', '.env.example': 'A=\nOLD=\n' });
  assert.equal(run(cwd).status, 0);
  assert.equal(run(cwd, '--strict').status, 1);
  assert.equal(JSON.parse(run(cwd, '--json').stdout).ok, true);
  assert.equal(run(cwd, '--nope').status, 2);
  assert.equal(run(cwd, 'missing-dir').status, 2);
});

test('--fix appends names without values and is idempotent', () => {
  const cwd = project({ 'a.py': 'os.getenv("SECRET")', '.env': 'SECRET=hunter2\n', '.env.example': 'A=' });
  assert.equal(run(cwd).status, 1);
  assert.equal(run(cwd, '--fix').status, 0);
  run(cwd, '--fix');
  assert.equal(readFileSync(join(cwd, '.env.example'), 'utf8'), 'A=\nSECRET=\n');
});

test('whole-line comments are not usage', () => {
  assert.deepEqual(names('// process.env.A\n/**\n * process.env.B\n */\n/* c */ process.env.C', '.js'), ['C']);
  assert.deepEqual(names('# os.getenv("A")\nos.getenv("B")', '.py'), ['B']);
});

test('destructuring with tricky defaults and type annotations', () => {
  assert.deepEqual(names("const { A = 'http://localhost', B, C } = process.env", '.js'), ['A', 'B', 'C']);
  assert.deepEqual(names("const { F = '{}', G } = process.env", '.js'), ['F', 'G']);
  assert.deepEqual(names('const { H }: Env = process.env', '.ts'), ['H']);
  assert.deepEqual(names('const { D = [x, Y, z], E } = process.env', '.js'), ['D', 'E']);
});

test('less common read forms', () => {
  const js = "process.env!.A; (process.env as any).B; Bun.env.C; process.env\n  .D;\nconst n = 1\n  * Number(process.env.E);";
  assert.deepEqual(names(js, '.ts'), ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual(names('"A" in os.environ\nf"{os.getenv(\'B\')}"', '.py'), ['A', 'B']);
  assert.deepEqual(names('ENV.fetch "A"\nENV.key?("B")\n"#{ENV[\'C\']}"', '.rb'), ['A', 'B', 'C']);
  assert.deepEqual(names('syscall.Getenv("A")', '.go'), ['A']);
});

test('strings, comments, writes and regex literals', () => {
  const js = `'set process.env.A first'; x(); // process.env.B
/* c
 process.env.C */
process.env.D = '1'; delete process.env.E; process.env.hasOwnProperty('k');
const r = /['"]/; process.env.F; const t = \`\${process.env.G}\`; process.env.H === 'x';`;
  assert.deepEqual(names(js, '.js'), ['F', 'G', 'H']);
  assert.deepEqual(names('"""\nos.getenv("A")\n"""\nos.environ["B"] = "1"', '.py'), []);
  assert.deepEqual(names("<!-- process.env.A -->\n<p>don't</p>\n{process.env.B}", '.vue'), ['B']);
  assert.deepEqual(names('{/* process.env.A */}\n// process.env.B\n<p>{process.env.C}</p>', '.tsx'), ['C']);
});

test('Vite built-ins are only ignored on import.meta.env', () => {
  assert.deepEqual(names('import.meta.env.MODE; process.env.BASE_URL', '.js'), ['BASE_URL']);
});

test('--fix keeps spaced and colon entries, and refuses unsafe files', (t) => {
  const spaced = project({ 'a.js': 'process.env.DB_URL; process.env.API', '.env.example': 'DB_URL = x\nAPI: y\n' });
  assert.equal(run(spaced).status, 0);
  const utf16 = project({ 'a.js': 'process.env.B', '.env.example': Buffer.from('\uFEFFA=1\n', 'utf16le') });
  assert.equal(run(utf16, '--fix').status, 2);
  const open = project({ 'a.js': 'process.env.B', '.env.example': 'A="oops\n' });
  assert.equal(run(open, '--fix').status, 2);
  if (process.platform === 'win32') return t.diagnostic('file symlink case skipped on Windows');
  const link = project({ 'a.js': 'process.env.B' });
  symlinkSync(join(link, 'nowhere'), join(link, '.env.example'));
  assert.equal(run(link, '--fix').status, 2);
});

test('nothing checked or a missing explicit example is an error', () => {
  assert.equal(run(project({ 'a.php': '' })).status, 2);
  assert.equal(run(project({ 'a.js': '' }), '-e', 'nope').status, 2);
});

test('follows symlinks without looping and reports skipped files', () => {
  const cwd = project({ 'real/a.js': 'process.env.A', 'src/big.js': 'x'.repeat(1024 * 1024 + 1) });
  symlinkSync(join(cwd, 'real'), join(cwd, 'src', 'shared'), 'junction');
  symlinkSync(join(cwd, 'src'), join(cwd, 'src', 'loop'), 'junction');
  const result = check({ cwd, paths: ['src'] });
  assert.deepEqual(result.missing.map((m) => m.name), ['A']);
  assert.deepEqual(result.skipped, ['src/big.js']);
});

test('a single very long line stays fast', () => {
  const start = Date.now();
  findInSource('process.env.A;'.repeat(70000), '.js');
  assert.ok(Date.now() - start < 3000);
});

test('markup text never hides a read', () => {
  for (const ext of ['.jsx', '.js']) {
    assert.deepEqual(names('<p>Put files in src/* first</p>;\nprocess.env.A', ext), ['A']);
    assert.deepEqual(names('<p>Docs: https://x.dev {process.env.B}</p>', ext), ['B']);
    assert.deepEqual(names("<p>Don't use {process.env.C}, it won't work</p>", ext), ['C']);
    assert.deepEqual(names('<p><Icon a={x} /> {process.env.D} </p>', ext), ['D']);
  }
});

test('division is not a regex literal', () => {
  assert.deepEqual(names('const r = total! / Number(process.env.A) / 2;\nx = y++ / process.env.B / 2;', '.ts'), ['A', 'B']);
});

test('Ruby quoting styles never hide a read', () => {
  for (const before of ["x =~ /don't/", "q = <<~SQL\n  it's\nSQL", "=begin\ndon't ENV['NO']\n=end", "%q(it's)"]) {
    assert.deepEqual(names(`${before}\nENV['A']`, '.rb'), ['A']);
  }
});

test('Python f-string braces and format specs', () => {
  assert.deepEqual(names(`f"{n:#010x} {os.getenv('A')}"`, '.py'), ['A']);
  assert.deepEqual(names('f"{{" + os.getenv("B") + "}}"', '.py'), ['B']);
});

test('TypeScript destructuring annotations', () => {
  assert.deepEqual(names('const { A, B }: Record<string, string> = process.env;', '.ts'), ['A', 'B']);
  assert.deepEqual(names('const { C } = (process.env as any);', '.ts'), ['C']);
  assert.deepEqual(names('const { D }: { D: string } = process.env;', '.ts'), ['D']);
});

test('unbalanced templates and f-strings do not hang', () => {
  const start = Date.now();
  findInSource('a = f"{{"\nb = f"{"\n'.repeat(200), '.py');
  findInSource('`${ `\n'.repeat(200), '.js');
  assert.ok(Date.now() - start < 5000);
});
