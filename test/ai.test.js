import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { redact, cleanComment } from '../src/ai.js';
import { parseExample } from '../src/index.js';

const CLI = fileURLToPath(new URL('../bin/envparity.js', import.meta.url));

function project(source) {
  const dir = mkdtempSync(join(tmpdir(), 'envparity-ai-'));
  writeFileSync(join(dir, 'a.js'), source);
  return dir;
}

// Async, because the fake server runs in this process.
function run(cwd, args, env = {}) {
  const child = spawn(process.execPath, [CLI, ...args], {
    cwd,
    env: { ...process.env, ANTHROPIC_API_KEY: '', ENVPARITY_AI_URL: '', ENVPARITY_AI_MODEL: '', ENVPARITY_AI_KEY: '', ...env },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  return new Promise((done) => child.on('close', (status) => done({ status, stdout, stderr })));
}

async function fakeAi(status, content) {
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      seen.push({ headers: req.headers, body });
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  // t.after() does not exist before Node 18.13, so let the server not hold the process open.
  server.unref();
  const env = { ENVPARITY_AI_URL: `http://127.0.0.1:${server.address().port}/v1`, ENVPARITY_AI_MODEL: 'm', ENVPARITY_AI_KEY: 'k' };
  return { seen, env };
}

test('adds comments, sends no secrets, and keeps --json clean', async () => {
  const { seen, env } = await fakeAi(200, 'Here: {"PORT":"Port the server listens on","KEY":"Payment key"}');
  const cwd = project('const port = process.env.PORT;\nconst key = process.env["KEY"] || "sk-live-abcdef123456";');
  const result = await run(cwd, ['--fix', '--ai-docs', '--json'], env);
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).fixed, 2);
  assert.equal(readFileSync(join(cwd, '.env.example'), 'utf8'), '# Payment key\nKEY=\n# Port the server listens on\nPORT=\n');
  assert.equal(seen[0].headers.authorization, 'Bearer k');
  assert.ok(!seen[0].body.includes('sk-live'));
});

test('a failing service still adds names', async () => {
  for (const [status, content] of [[500, ''], [200, 'no json'], [200, '{bad']]) {
    const { env } = await fakeAi(status, content);
    const cwd = project('process.env.A');
    const result = await run(cwd, ['--fix', '--ai-docs'], env);
    assert.equal(result.status, 0);
    assert.match(result.stderr, /not generated/);
    assert.equal(readFileSync(join(cwd, '.env.example'), 'utf8'), 'A=\n');
  }
});

test('setup mistakes exit 2 without writing', async () => {
  const cwd = project('process.env.A');
  for (const [args, env] of [
    [['--ai-docs'], {}],
    [['--fix', '--ai-docs'], {}],
    [['--fix', '--ai-docs'], { ENVPARITY_AI_URL: 'http://example.com', ENVPARITY_AI_MODEL: 'm' }],
    [['--fix', '--ai-docs'], { ENVPARITY_AI_URL: 'https://example.com' }],
  ]) {
    assert.equal((await run(cwd, args, env)).status, 2);
  }
  assert.ok(!existsSync(join(cwd, '.env.example')));
});

test('redact removes likely secrets and keeps names', () => {
  const out = redact([
    'a = env["MY_VAR"] || "hunter2"',
    'url = postgres://bob:pw@db/x',
    '# token ghp_abcdefghijklmnop1234567890',
    'const REALLY_LONG_VARIABLE_NAME_HERE = 1',
    "x = 'unterminated secret value",
    '-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----',
  ].join('\n'));
  for (const secret of ['hunter2', 'bob:pw', 'ghp_', 'unterminated secret', 'MIIabc']) assert.ok(!out.includes(secret), secret);
  assert.match(out, /"MY_VAR"/);
  assert.match(out, /REALLY_LONG_VARIABLE_NAME_HERE/);
});

test('model output cannot add entries or break the file', () => {
  const comment = cleanComment('# Port\nEVIL=1\r\u2028"');
  assert.ok(!/[\r\n=]/.test(comment));
  assert.deepEqual([...parseExample(`# ${comment}\nA=\n`)], ['A']);
  assert.equal(cleanComment({}), '');
  assert.ok(cleanComment('x '.repeat(500)).length <= 100);
});
