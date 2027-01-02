# envparity

[![CI](https://github.com/VORTEXXXX1886/envparity/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/VORTEXXXX1886/envparity/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/VORTEXXXX1886/envparity)](https://github.com/VORTEXXXX1886/envparity/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Fail CI when your code reads an environment variable that `.env.example` does not list.

No dependencies. Reads JavaScript/TypeScript (including Vue, Svelte, Astro), Python, Go and Ruby (including ERB). Never opens your `.env`.

## Set up in 3 steps

1. In your project folder, create `.env.example` from what your code reads (needs Node.js 18.11+ and Git):

   ```sh
   npx github:VORTEXXXX1886/envparity --fix
   ```

2. Open `.env.example`, remove anything you don't want documented and commit it. It holds names only, never your values.

3. To check every push and pull request, save this as `.github/workflows/envparity.yml`:

   ```yaml
   name: envparity
   on: [push, pull_request]
   permissions:
     contents: read
   jobs:
     envparity:
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@v4
         - uses: VORTEXXXX1886/envparity@v0.3.1
   ```

## Quick start

Requires Node.js 18.11 or newer. Run it from the folder that holds your example file:

```sh
npx github:VORTEXXXX1886/envparity
```

This runs the latest code straight from GitHub, so keep the `github:` prefix. You need Git installed.

Without Git or `npx`, [download the ZIP](https://github.com/VORTEXXXX1886/envparity/archive/refs/heads/main.zip), unzip it, and run this from your project folder:

```sh
node path/to/envparity-main/bin/envparity.js
```

The examples below use `envparity` for short; type one of the commands above in its place.

### GitHub Actions

```yaml
- uses: actions/checkout@v4
- uses: VORTEXXXX1886/envparity@v0.3.1
  with:
    exclude: |
      tests
```

Each missing variable is annotated on the first line that reads it (GitHub displays a limited number per step). Other inputs: `ignore`, `args` and `working-directory`.

### pre-commit

Install [pre-commit](https://pre-commit.com), add this to `.pre-commit-config.yaml`, then run `pre-commit install`:

```yaml
repos:
  - repo: https://github.com/VORTEXXXX1886/envparity
    rev: v0.3.1
    hooks:
      - id: envparity
        args: [--exclude, tests]
```

## Usage

```
envparity [options] [paths...]

  -e, --example <file>  Example file (default: .env.example, .env.sample or .env.template)
  -i, --ignore <name>   Ignore a name; * is a wildcard; repeatable
  -x, --exclude <path>  Skip a folder or file; * is a wildcard; repeatable
  -r, --reader <name>   Also treat name('VAR') as a read; repeatable
  -s, --strict          Also fail on documented but unused variables
  -t, --tui             Review results interactively
      --fix             Append missing names (never values) to the example file
      --ai-docs         With --fix, add an AI-written comment above each name
      --json            Print JSON
      --github          Print GitHub Actions annotations
```

```
$ envparity
Missing from .env.example:
  STRIPE_KEY  src/pay.js:4
Listed in .env.example but never read:
  OLD_FLAG
```

## AI comments

Opt in with `--ai-docs` to describe each name as `--fix` adds it:

```sh
ANTHROPIC_API_KEY=your-key npx github:VORTEXXXX1886/envparity --fix --ai-docs
```

```sh
# Secret key used to create Stripe payments
STRIPE_KEY=
```

To use an OpenAI-compatible service or a local model instead, set `ENVPARITY_AI_URL` (the full chat completions URL), `ENVPARITY_AI_MODEL` and, if needed, `ENVPARITY_AI_KEY`. `ENVPARITY_AI_MODEL` also changes the Anthropic model.

**What is sent:** for each missing name, its name and the few lines around the first place it is read. String contents and long tokens are removed first, but this is best effort, so don't use it on code you can't share with the service. Your `.env` is never opened. The service may charge you. Review the comments, which can be wrong. Without `--ai-docs`, nothing is sent anywhere.

## Terminal UI

`envparity --tui` lists every problem and lets you fix them one by one.

| Key | Action |
|---|---|
| `↑` `↓` or `j` `k` | Move |
| `space` | Select |
| `enter` | Show where the variable is read |
| `a` | Add missing names to the example file |
| `i` | Ignore (saved to `envparity.json`) |
| `r` | Rescan |
| `q` | Quit |

## Configuration

Optional `envparity.json` in the folder you run from:

```json
{
  "ignore": ["AWS_*"],
  "exclude": ["tests", "*.test.js"],
  "strict": true
}
```

Also accepted: `example` and `paths`. Unknown keys are an error, so typos cannot silently weaken the check. Command-line `--ignore` and `--exclude` add to the file's lists.

Exit codes: `0` ok, `1` problems found, `2` could not check (bad option, no source files, unreadable file).

Add `envparity-ignore` anywhere on a line to skip that line.

If a name is read dynamically, declare it in a comment (0.2.2 or newer). Put only names after `envparity-reads`, separated by spaces or commas:

```js
// envparity-reads OPENAI_API_KEY ANTHROPIC_API_KEY
const key = process.env[provider.apiKeyEnv];
```

## Security and privacy

- No dependencies and no install scripts.
- No network requests unless you pass `--ai-docs`.
- Your `.env` is not opened unless you name it as the example file.
- The workflow above only needs read access to your code.
- To pin the Action so its code cannot change under you, use a full commit SHA instead of a tag.

CI runs the tests on Linux, Windows and macOS with Node.js 18, 20, 22 and 24. To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Helper functions

If your project reads variables through its own function, such as `env('API_KEY')` or `GetEnvOrDefault("PORT", 3000)`, list the function names (0.4.0 or newer):

```json
{
  "readers": ["env", "GetEnvOrDefault"]
}
```

Or pass `--reader env`. The name must be a string literal in the first argument.

## Limitations

envparity uses a lightweight lexer, not a full parser. It does **not** see:

- dynamic names, such as `process.env[key]` (declare them with `envparity-reads`)
- aliases, such as `const env = process.env; env.X`
- your own or a library's helper functions, such as Django `env('X')`, unless listed in `readers`
- Pydantic settings and typed `env.X` objects
- shell scripts, Dockerfiles or YAML

So a variable used only that way can show up as "never read". This is why unused variables only fail with `--strict`. Unusual regex literals in JavaScript can confuse the lexer. In Ruby, JSX and template files, a mention inside a string or trailing comment may be reported; use `envparity-ignore`.

Folders skipped everywhere: `node_modules`, `.git`, `venv`, `.venv`, `__pycache__`, `.next`, `.nuxt`, `.svelte-kit`. Folders named `dist`, `build`, `out`, `coverage`, `vendor` or `target` are skipped only when they sit beside a project file such as `package.json` or `go.mod`. Files over 1 MiB and minified JavaScript are skipped and reported. Common runtime variables such as `PATH`, `CI` and `GITHUB_*` are ignored.

Exclude patterns support `*` and `?`, are relative to the current directory, and match a name at any depth unless they contain `/`.

## Troubleshooting

| What you see | What to do |
|---|---|
| `.env.example not found` | Run with `--fix`, or point to your file with `--example <file>`. |
| `no supported source files found` | Run it from your project folder. Only JS/TS, Python, Go and Ruby are read. |
| Test-only variables are reported | Add `--exclude tests`, or set `exclude` in `envparity.json`. |
| A variable you use is "never read" | A library may read it for you, or the name is dynamic. Declare it with `// envparity-reads NAME` (`#` in Python and Ruby). This only fails the check with `--strict`. |
| A variable you set in your host is reported | Document it, or skip it with `--ignore NAME`. |
| `npx` cannot find the package | Keep the `github:` prefix and check that Git is installed. |
| `--tui needs an interactive terminal` | Run it directly in a terminal, not in CI or through a pipe. |

Still stuck? [Open an issue](https://github.com/VORTEXXXX1886/envparity/issues) with the command you ran and its output.

## Alternatives

[dotenv-diff](https://github.com/Chrilleweb/dotenv-diff) solves a similar problem for JavaScript and TypeScript. envparity is aimed at projects that mix JS/TS with Python, Go or Ruby and want no dependencies.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [changelog](CHANGELOG.md).

## License

[MIT](LICENSE)
