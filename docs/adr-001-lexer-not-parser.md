# ADR-001: Lexer and patterns instead of language parsers

**Status:** Accepted
**Date:** 2026-12-30

## Context
The tool must find literal environment variable reads in four languages and be quick to add to CI.

## Options
| Option | Pros | Cons |
|---|---|---|
| Regex only | Tiny | Counts comments and strings; broke on real destructuring |
| Small lexer + regex | No dependencies; handles comments and strings | Not exact for unusual syntax |
| Real parser per language | Most accurate | Several heavy dependencies |

## Decision
Small lexer plus patterns for plain JavaScript/TypeScript, Python and Go. JSX, template files and Ruby only have line-starting comments blanked: a false warning is better than a hidden read.

## Consequences
Aliases and dynamic names are not detected and are documented as limitations. Revisit, starting with a JavaScript parser, if users report frequent misses.
