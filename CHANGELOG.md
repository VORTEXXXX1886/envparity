# Changelog

## 0.4.0

- `readers` setting and `--reader` flag for your own helper functions, such as `env('X')`
- Ruby `.erb` and `.rake` files are scanned
- A prefix such as `"APP_" + name` is no longer reported as a variable
- Minified JavaScript is skipped and reported

## 0.3.1

- Fixed regular expressions that could stall the scan on files with very long runs of whitespace.

## 0.3.0

- `--ai-docs` adds an AI-written comment above each name added by `--fix`
- Setup guide and troubleshooting in the README
- The missing-example warning suggests `--fix`

## 0.2.2

- `envparity-reads` comment declares variables that are read dynamically

## 0.2.1

- Action renamed to "envparity check" for the Marketplace
- Includes the pre-commit hook and GitHub-only distribution

## 0.2.0

- Interactive terminal UI (`--tui`)
- `envparity.json` config file
- `--exclude` and `--github` options
- GitHub Action
- Detects `.env.sample` and `.env.template`
- Source folders named like build output are no longer skipped
