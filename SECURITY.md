# Security

## Reporting a vulnerability

Please don't post details in a public issue. Open the repository's **Security** tab and choose **Report a vulnerability**. If that button is missing, open an issue that only asks for a private way to reach the maintainer.

Include the version (`envparity --version`), the steps to reproduce and what an attacker could do.

## Supported versions

Fixes go into the latest release.

## What envparity does on your machine

- Reads source files and your example file. It does not open `.env` unless you name it with `--example` or in `envparity.json`.
- Writes only when you ask: `--fix` appends names to the example file, and the terminal UI can also save `envparity.json`.
- Has no dependencies and no install scripts, and starts no other programs.
- Makes no network requests unless you pass `--ai-docs`.

## `--ai-docs`

This option sends names and nearby lines of code to the AI service you configure. String contents and long tokens are removed first, on a best-effort basis. Don't use it on code you can't share with that service. The address and key are read from environment variables only, never from `envparity.json`, so a repository's config cannot redirect them.
