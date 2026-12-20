# Changelog

All notable changes to this extension are documented here.
Version numbers follow the supported XCX language version.

## [5.0.0] - 2026-12-20

XCX 5.0a support.

### Added
- Pattern matching (`match`/`when`/`if (guard)`/`else`/`end`) syntax highlighting, indentation/folding rules, hover documentation, and snippets (`match`, `matche`, `when`, `wheng`).
- Error recovery arms (`on halt.error`, `on halt.fatal`, `as e`) and `halt.fatal @code` modifier highlighting, hover documentation, linter checks (`S117`, `S118`, `on halt.alert`), and snippets (`onerr`, `onfatal`, `fatalcode`).
- SMTP mailer (`mail:` type/blocks, `.send { ... };`, `array:mail`, and `mail.escape` / `mail.render` / `mail.render_text` module calls) highlighting, Outline symbols, hover documentation, linter support, and snippets.
- Key-value loop snippet (`forkv` for `for k, v in`), `b(...)` and full-name casts (`int(...)`, `float(...)`, `str(...)`, `bool(...)`) highlighting, `.type()` snippet (`typeof`), JSON `.delete()`/`.keys()` snippets, `serve:` `max_body`/`before`/`@before` support, `net.request` `binary = true` support, `crypto.hash(..., "sha256")`, `store.zipFiles`, and `date.ms`.
- Linter checks for `S114` (reserved cast function names `i`/`f`/`s`/`b`), `S115` (nested `func`/`fiber` definitions), and `S208` (`yield` inside `func`), plus skipping `--- ... *---` multi-line block comments.

### Changed
- Upgraded `S112` block-terminator semicolon checks (`end;`, `then;`, `do;`, `else;`, `match ...;`, `};`) from deprecation warnings to errors, while keeping `.send { ... };` expressions valid.
- Updated `fiberh`, `fiber`, `fiberpipe`, `handleopts`, and `handle404` snippets to satisfy `S210` return requirements and explicit CORS headers.

### Fixed
- Linter false positives on multiline raw JSON, strings, grouped expressions, and chained calls.

### Removed
- PAX language, grammar, hover docs, snippets, and `.pax` file icon support (following the migration of PAX manifests to TOML `project.toml`).

## [4.4.0] - 2026-09-16

XCX 4.4 support.

### Added
- Hover documentation for XCX keywords, types, built-in modules, column attributes and operators (plus PAX manifest fields).
- Document symbol provider — functions, fibers, constants and `serve:`/`database:`/`table:`/`map:` blocks now appear in the Outline view and breadcrumbs.
- `xcx.linter.enabled` setting to turn the real-time diagnostics off.
- JSON syntax highlighting inside `<<< ... >>>` raw blocks (embeds the built-in JSON grammar).
- Indentation rules: pressing Enter after `then`/`do`/`{`/`[` increases indent; `end`, `}`, `]`, `else` dedent — with or without the (now optional) trailing semicolon.
- Deprecation warnings for semicolons after block terminators (`end;`, `then;`, `do;`, `else;`, `};`) — optional in XCX 4.4, removed in XCX 5.0.

### Changed
- Diagnostic messages are now in English (previously Polish).
- The linter no longer requires a semicolon after single-line block declarations — `array:`, `set:`, `map:`, `table:` and `database:` with an inline `{ ... }` body are complete without one (block-terminator rules apply).
- All snippets use the XCX 4.4 style — no semicolons after `end`, `then`, `do`, `else` or block closers.
- `ovsx` moved from `dependencies` to `devDependencies` — it is a publishing tool and is no longer packaged into the VSIX.

### Removed
- Support for the `els` and `elf` aliases (use `else` and `elif`).

## [4.3.0] - 2026-09-01

### Added
- XCX 4.3 as the declared supported language version (extension version, description, README).
- Highlighting for `\xNN` (hex) and `\NNN` (octal) string escape sequences.
- `json` highlighted as a built-in module (`json.parse(...)`); `date.now()` and other `date.` calls now highlight `date` as a module instead of a type.

### Fixed
- `engines.vscode` raised from `^1.7.0` to `^1.44.0` — the extension uses the semantic tokens API, available since VS Code 1.44.
- `package.json` repository/homepage/bugs pointed to the wrong GitHub org (`xcx-lang` instead of `xcxlang-org`).
- Duplicate pattern in the missing-semicolon diagnostic rule list.
- Semantic tokens legend was rebuilt on every provider call; it is now created once at activation.

## [4.2.0] - 2026-07-17

### Changed
- License changed to Apache-2.0.
- README and packaging updates (Marketplace and Open VSX links).

## [4.1.0] - 2026-06-24

### Added
- Semantic tokens provider so multi-line comments (`---` ... `*---`) render as comments.

## [4.0.0] - 2026-06-14

### Changed
- Reworked snippet set.
- Updates to the XCX and PAX grammars.
