# XCX Language Support

Rich language support for the **XCX 5.0a** programming language in Visual Studio Code.

[🌐 Website](https://xcxlang.com) · [📦 PAX Registry](https://pax.xcxlang.com) · [▶ Playground](https://playground.xcxlang.com) · [GitHub](https://github.com/xcxlang-org/xcx) · [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=xcxlang-org.xcx-vscode) · [Open VSX](https://open-vsx.org/extension/xcxlang-org/xcx-vscode)

## Features

- **Syntax Highlighting** — comprehensive highlighting for all XCX 5.0 keywords (`match`, `when`, `on`, ...), types (`mail`, `array:mail`, `b(...)` and full-name casts), operators (`|`, `>!`, `>?`, `->`, `::`, `++`), literals, column attributes (`@pk`, `@unique`, `@optional`, `@default`, `@fk`), decorators (`@step`, `@wait`, `@code`, `@before`), terminal commands, and built-in modules (`mail`, `net`, `store`, `crypto`, ...). JSON inside `<<< ... >>>` raw blocks is highlighted as JSON.
- **Hover Documentation** — hover over keywords (`match`, `when`, `on`, ...), types (`mail`, ...), built-in modules, column attributes, decorators (`@code`, `@before`), and operators for inline reference docs.
- **Outline / Document Symbols** — functions, fibers, constants and `serve:` / `database:` / `table:` / `map:` / `mail:` blocks appear in the Outline view and breadcrumbs.
- **Snippets** — handy snippets for all XCX 5.0 language constructs (`match`/`when`, `on halt.*`, `mail:`/`.send`, `for k, v in`, etc.).
- **Diagnostics (Linter)** — real-time detection of common XCX 5.0 errors: missing semicolons, forbidden block semicolons (`S112` on `end;`, `then;`, `do;`, `else;`, `};`, while allowing `send { ... };`), `S114` reserved cast names, `S115` nested definitions, `S117`/`S118` `@code` checks, `S208` `yield` inside `func`, `on halt.alert`, missing `then`/`do`, unclosed `<<<` blocks, and malformed `yield from`. Can be disabled with `xcx.linter.enabled`.
- **Language Configuration** — bracket matching, auto-closing pairs, comment toggling (`---`), and smart indentation (`then`/`do`/`match`/`on halt.*`/`{` indent on Enter; `end`/`}`/`else` dedent).
- **File Icons** — custom icon for `.xcx` files.

---

## Links

| | |
|---|---|
| Official website | [xcxlang.com](https://xcxlang.com) |
| PAX Registry | [pax.xcxlang.com](https://pax.xcxlang.com) |
| Web Playground | [playground.xcxlang.com](https://playground.xcxlang.com) |
| GitHub | [xcxlang-org/xcx](https://github.com/xcxlang-org/xcx) |
| VS Code Marketplace | [xcxlang-org.xcx-vscode](https://marketplace.visualstudio.com/items?itemName=xcxlang-org.xcx-vscode) |
| Open VSX Registry | [xcxlang-org/xcx-vscode](https://open-vsx.org/extension/xcxlang-org/xcx-vscode) |

---

## Installation

### From VS Code Marketplace
Search for **XCX Language Support** in the Extensions view (`Ctrl+Shift+X`) or install directly from the [Marketplace page](https://marketplace.visualstudio.com/items?itemName=xcxlang-org.xcx-vscode).

### From Open VSX (VSCodium, other Open VSX-based editors)
Install from the [Open VSX Registry page](https://open-vsx.org/extension/xcxlang-org/xcx-vscode).

### Manual install (.vsix)
1. Download the `.vsix` file.
2. Open VS Code.
3. Go to the Extensions view (`Ctrl+Shift+X`).
4. Click the `...` menu and select **Install from VSIX...**.
5. Choose the downloaded `.vsix` file.

---
