# envparity

Fail CI when your code reads an environment variable that `.env.example` does not list.

No dependencies. Reads JavaScript/TypeScript (including Vue, Svelte, Astro), Python, Go and Ruby. Never opens your `.env`.

## Install

Requires Node.js 18.11 or newer. Not yet on npm, so run it from a clone:

```sh
git clone https://github.com/VORTEXXXX1886/envparity
node envparity/bin/envparity.js path/to/your/project
```

## Usage

```
envparity [options] [paths...]

  -e, --example <file>  Example file (default: .env.example)
  -i, --ignore <name>   Ignore a name; * is a wildcard; repeatable
  -s, --strict          Also fail on documented but unused variables
      --fix             Append missing names (never values) to the example file
      --json            Print JSON
```

Paths and `--example` are relative to the current directory. Run it from the folder that holds your example file.

```
$ envparity
Missing from .env.example:
  STRIPE_KEY  src/pay.js:4
Listed in .env.example but never read:
  OLD_FLAG
```

Exit codes: `0` ok, `1` problems found, `2` could not check (bad option, no source files, unreadable file).

Add `envparity-ignore` anywhere on a line to skip that line.

## Limitations

envparity uses a lightweight lexer, not a full parser. It does **not** see:

- dynamic names, such as `process.env[key]`
- aliases, such as `const env = process.env; env.X`
- wrappers from config libraries, such as Django `env('X')` or Pydantic settings
- shell scripts, Dockerfiles or YAML

So a variable used only that way can show up as "never read". This is why unused variables only fail with `--strict`. Unusual regex literals in JavaScript can confuse the lexer. In Ruby, JSX and template files, a mention inside a string or trailing comment may be reported; use `envparity-ignore`.

`node_modules`, `vendor`, `dist`, `build`, virtualenvs and similar folders are skipped, as are files over 1 MiB (reported). Common runtime variables such as `PATH`, `CI` and `GITHUB_*` are ignored.

## License

MIT
