const vscode = require('vscode');

function activate(context) {
    const diagnostics = vscode.languages.createDiagnosticCollection('xcx');
    context.subscriptions.push(diagnostics);

    if (vscode.window.activeTextEditor) {
        validateDocument(vscode.window.activeTextEditor.document, diagnostics);
    }

    context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument(e => validateDocument(e.document, diagnostics))
    );
    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor(ed => { if (ed) validateDocument(ed.document, diagnostics); })
    );
    context.subscriptions.push(
        vscode.workspace.onDidCloseTextDocument(doc => diagnostics.delete(doc.uri))
    );
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(e => {
            if (!e.affectsConfiguration('xcx.linter')) return;
            for (const doc of vscode.workspace.textDocuments) {
                if (doc.languageId !== 'xcx') continue;
                if (linterEnabled()) validateDocument(doc, diagnostics);
                else diagnostics.delete(doc.uri);
            }
        })
    );

    // ── Providers ────────────────────────────────────────────────
    const selector = [{ language: 'xcx' }];
    context.subscriptions.push(
        vscode.languages.registerHoverProvider(selector, new XcxHoverProvider())
    );
    context.subscriptions.push(
        vscode.languages.registerDocumentSymbolProvider(
            { language: 'xcx' },
            new XcxDocumentSymbolProvider()
        )
    );

    // ── <<< auto-expand ──────────────────────────────────────────
    // VS Code's autoClosingPairs turns <<< into <<<>>> with cursor between them.
    // We detect that and immediately expand it to <<<{}>>> with cursor inside {}.
    context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument(e => {
            if (e.document.languageId !== 'xcx') return;
            for (const change of e.contentChanges) {
                // We're looking for the third '<' being typed (text === '<')
                if (change.text !== '<') continue;

                const editor = vscode.window.activeTextEditor;
                if (!editor || editor.document !== e.document) continue;

                // After VS Code processes autoClosingPairs the line now contains <<<>>>
                // and the cursor sits between <<< and >>>
                const cursor = editor.selection.active;
                const lineText = editor.document.lineAt(cursor.line).text;
                const col = cursor.character;

                // Expect: ...<<<>>> where cursor is right after <<<, i.e. before >>>
                if (lineText.slice(col - 3, col) !== '<<<') continue;
                if (lineText.slice(col, col + 3) !== '>>>') continue;

                // Replace <<<>>> with <<<{}>>> and place cursor between { and }
                editor.edit(eb => {
                    const range = new vscode.Range(
                        new vscode.Position(cursor.line, col - 3),
                        new vscode.Position(cursor.line, col + 3)
                    );
                    eb.replace(range, '<<<{}>>>');
                }, { undoStopBefore: false, undoStopAfter: false }).then(() => {
                    // cursor goes between { and }, which is at col - 3 + 4
                    const newCol = col - 3 + 4;
                    const newPos = new vscode.Position(cursor.line, newCol);
                    editor.selection = new vscode.Selection(newPos, newPos);
                });
            }
        })
    );

    // ── Semantic Token Comments ──────────────────────────────────
    const legend = new vscode.SemanticTokensLegend(['comment'], []);
    context.subscriptions.push(
        vscode.languages.registerDocumentSemanticTokensProvider(
            { language: 'xcx' },
            new XcxSemanticTokensProvider(legend),
            legend
        )
    );
}

function deactivate() { }

function linterEnabled() {
    return vscode.workspace.getConfiguration('xcx').get('linter.enabled', true);
}

function validateDocument(document, diagnostics) {
    if (document.languageId !== 'xcx') return;
    if (!linterEnabled()) {
        diagnostics.delete(document.uri);
        return;
    }
    const errors = [];
    const lines = document.getText().split('\n');
    const scanned = scanLintLines(lines, errors);
    const braceStack = [];
    let parens = 0, brackets = 0;
    let pending = '';

    // Find the following code line, ignoring blank lines and comments.
    const nextCode = new Array(lines.length);
    let next = '';
    for (let i = lines.length - 1; i >= 0; i--) {
        nextCode[i] = next;
        if (scanned[i].cleaned.trim()) next = scanned[i].cleaned.trim();
    }

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        const codeTrimmed = scanned[i].cleaned.trim();
        if (!codeTrimmed) continue;

        const inFunc = braceStack.includes('func');
        const inFiber = braceStack.includes('fiber');
        const inConfig = braceStack.some(k => k === 'config' || k === 'send' || k === 'request');

        const logicalCode = pending ? pending + ' ' + codeTrimmed : codeTrimmed;
        for (const ch of codeTrimmed) {
            if (ch === '(') parens++;
            else if (ch === ')') parens = Math.max(0, parens - 1);
            else if (ch === '[') brackets++;
            else if (ch === ']') brackets = Math.max(0, brackets - 1);
        }

        // Raw blocks, strings, grouped expressions, method chains and
        // arithmetic continuations are not complete statements yet.
        const continuing = scanned[i].openLiteral || parens > 0 || brackets > 0 ||
            (!codeTrimmed.endsWith(';') &&
                (/^(?:\.[a-zA-Z_]\w*\s*\(|[+*/%]|-\s|AND\b|OR\b)/.test(nextCode[i]) ||
                 /(?:[+*/%=-]|\bAND|\bOR)\s*$/.test(codeTrimmed)));

        const { opens, closes } = countBraces(codeTrimmed);
        let closedKind = null;
        if (closes > opens && braceStack.length > 0) {
            for (let c = 0; c < closes - opens; c++) {
                closedKind = braceStack.pop();
            }
        }

        const lineOpensSend = /\.send\s*\{/.test(logicalCode);
        const isClosedSend = (closedKind === 'send') || (opens > 0 && opens === closes && lineOpensSend);

        if (!continuing) {
            checkMissingSemicolon(logicalCode, logicalCode, raw, i, errors, inConfig, isClosedSend);
            checkIfThen(logicalCode, raw, i, errors);
            checkWhileDo(logicalCode, raw, i, errors);
            checkForDo(logicalCode, raw, i, errors);
            checkFuncFiberBrace(logicalCode, raw, i, errors);
            checkBlockSemicolon(logicalCode, raw, i, errors, isClosedSend);
            checkYieldFrom(logicalCode, raw, i, errors);
        }
        checkReservedFuncName(codeTrimmed, raw, i, errors);
        checkNestedDefinition(codeTrimmed, raw, i, errors, inFunc || inFiber);
        checkYieldInFunc(codeTrimmed, raw, i, errors, inFunc);
        checkHaltModifiers(codeTrimmed, codeTrimmed, raw, i, errors);

        if (opens > closes) {
            const kind = classifyBraceOpen(logicalCode);
            for (let o = 0; o < opens - closes; o++) {
                braceStack.push(o === 0 ? kind : 'other');
            }
        }
        pending = continuing ? logicalCode : '';
    }
    diagnostics.set(document.uri, errors);
}

// ── helpers ──────────────────────────────────────────────────

function getBlockCommentMask(lines) {
    const mask = new Array(lines.length).fill(false);
    let inBlockComment = false;
    for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        if (inBlockComment) {
            mask[i] = true;
            if (trimmed === '*---') inBlockComment = false;
            continue;
        }
        if (trimmed === '---') {
            let closes = false;
            for (let j = i + 1; j < lines.length; j++) {
                const t = lines[j].trim();
                if (t === '*---') { closes = true; break; }
                if (t === '---') break;
            }
            if (closes) {
                inBlockComment = true;
                mask[i] = true;
            }
        }
    }
    return mask;
}

function stripComment(line) {
    let inStr = false;
    for (let i = 0; i < line.length - 2; i++) {
        if (line[i] === '"') {
            let escape = false;
            let k = i - 1;
            while (k >= 0 && line[k] === '\\') { escape = !escape; k--; }
            if (!escape) inStr = !inStr;
        }
        if (!inStr && line[i] === '-' && line[i + 1] === '-' && line[i + 2] === '-') {
            return line.substring(0, i);
        }
    }
    return line;
}

// Mask quoted content, raw blocks and comments with state shared across lines.
// See the XCX lexer: a raw literal ends at the first >>>, even on a later line.
function scanLintLines(lines, errors) {
    const blockComments = getBlockCommentMask(lines);
    let inString = false;
    let rawStart = null;
    const scanned = lines.map((line, lineIdx) => {
        let cleaned = '';
        if (!inString && !rawStart && blockComments[lineIdx]) {
            return { cleaned, openLiteral: false };
        }
        for (let i = 0; i < line.length;) {
            if (rawStart) {
                if (line.startsWith('>>>', i)) {
                    rawStart = null;
                    cleaned += '>>>';
                    i += 3;
                } else i++;
                continue;
            }
            if (inString) {
                if (line[i] === '\\' && i + 1 < line.length) {
                    i += 2;
                    continue;
                }
                if (line[i] === '"') {
                    inString = false;
                    cleaned += '"';
                }
                i++;
                continue;
            }
            if (line.startsWith('---', i)) break;
            if (line.startsWith('<<<', i)) {
                rawStart = { line: lineIdx, col: i };
                cleaned += '<<<';
                i += 3;
                continue;
            }
            if (line.startsWith('>>>', i)) {
                errors.push(makeDiag(lineIdx, i, i + 3,
                    "Unexpected '>>>' without matching '<<<'."));
                cleaned += '>>>';
                i += 3;
                continue;
            }
            if (line[i] === '"') inString = true;
            cleaned += line[i++];
        }
        return { cleaned, openLiteral: inString || rawStart !== null };
    });
    if (rawStart) {
        errors.push(makeDiag(rawStart.line, rawStart.col, rawStart.col + 3,
            "Unclosed JSON block '<<<' - missing '>>>' before end of file."));
    }
    return scanned;
}

function countBraces(cleanedLine) {
    let opens = 0, closes = 0;
    for (let i = 0; i < cleanedLine.length; i++) {
        if (cleanedLine[i] === '{') opens++;
        else if (cleanedLine[i] === '}') closes++;
    }
    return { opens, closes };
}

function classifyBraceOpen(codeTrimmed) {
    if (/^func\b/.test(codeTrimmed)) return 'func';
    if (/^fiber\b/.test(codeTrimmed)) return 'fiber';
    if (/\.send\s*\{/.test(codeTrimmed)) return 'send';
    if (/\bnet\.request\s*\{/.test(codeTrimmed)) return 'request';
    if (/^(serve|database|table|map|mail)\s*:/.test(codeTrimmed)) return 'config';
    if (/^(array|set):[a-zA-Z0-9_]*\s*:/.test(codeTrimmed)) return 'config';
    return 'other';
}

function makeDiag(lineIdx, colStart, colEnd, message, severity) {
    const range = new vscode.Range(
        new vscode.Position(lineIdx, colStart),
        new vscode.Position(lineIdx, colEnd)
    );
    const diag = new vscode.Diagnostic(range, message, severity ?? vscode.DiagnosticSeverity.Error);
    diag.source = 'xcx';
    return diag;
}

function endCol(raw) { return raw.trimEnd().length; }

// ── checks ────────────────────────────────────────────────────

function checkMissingSemicolon(trimmed, codeTrimmed, raw, i, errors, inConfig, isClosedSend) {
    if (isClosedSend) {
        if (!trimmed.trimEnd().endsWith(';')) {
            const col = endCol(raw);
            errors.push(makeDiag(i, col, col + 1, "Missing semicolon ';' at end of send statement."));
        }
        return;
    }
    if (inConfig) return;

    const skip = [
        /\{$/, /^end[;\s]/, /^end$/, /^\};/, /^\}$/,
        /^---/, /^<<</, /^>>>/,
        /^(serve|table|map|database|mail)\s*:\s*[a-zA-Z_][a-zA-Z0-9_]*\s*$/,
        /^columns\s*=/, /^rows\s*=/, /^schema\s*=/, /^data\s*=/,
        /^port\s*=/, /^host\s*=/, /^workers\s*=/, /^max_body\s*=/, /^before\s*=/, /^routes\s*=/,
        /^engine\s*=/, /^path\s*=/, /^timeout\s*=/, /^readonly\s*=/,
        /^tls\s*=/, /^allow_plaintext\s*=/, /^user\s*=/, /^pass\s*=/, /^from\s*=/,
        /^allow\s*=/, /^rate\s*=/, /^retries\s*=/, /^dry_run\s*=/,
        /^to\s*=/, /^cc\s*=/, /^bcc\s*=/, /^reply_to\s*=/, /^subject\s*=/,
        /^text\s*=/, /^html\s*=/, /^attachments\s*=/,
        /^\[/, /^\]$/, /,$/, /^".*::/, /^\*/,
        /^elseif\b/, /^elif\b/, /^else[;\s]/,
        /^else$/,
        /^match\b/, /^when\b/, /=\s*match\b/,
        /^yield\s+from\b/,
        /^net\.request\s*\{/, /^net\.request\s*$/,
        /^method\s*=/, /^url\s*=/, /^headers\s*=/, /^body\s*=/, /^binary\s*=/,
    ];
    for (const p of skip) if (p.test(codeTrimmed)) return;

    const needs = [
        // short-form primitive type declarations: i: x = ..., f: y = ..., etc.
        /^(i|f|s|b)\s*:/,
        // long-form aliases: int: x, float: y, str: z, bool: flag
        /^(int|float|str|bool)\s*:/,
        // complex types
        /^(json|date|array:[a-zA-Z]+|set:[NZQSBC]|map(?::[a-zA-Z]+<->[a-zA-Z]+)?|table|fiber(?::[a-zA-Z]+)?|database|mail)\s*:/,
        /^const\s/, /^>!/, /^>\?/, /^@wait\s/,
        /^halt\.(alert|error|fatal)/,
        /^on\s+halt\.(error|fatal)/,
        /^include\s/, /^yield\b/, /^return\b/,
        /^break$/, /^continue$/,
        /^\.[a-zA-Z]+\s*![a-z]+/,
        /^\.terminal\s*!/,
        /^[a-zA-Z_][a-zA-Z0-9_.]*\s*=[^=]/,
        /^[a-zA-Z_][a-zA-Z0-9_.]*\(.*\)\s*$/,
        /^store\./, /^mail\.(render|render_text|escape)\(/, /^db\.[a-zA-Z]+\.(insert|update|delete)/,
        /^[a-zA-Z_][a-zA-Z0-9_.]*\.(insert|update|delete|push|set|bind|add|remove|clear|sync|drop|save|truncate|exec|begin|commit|rollback|close)\(/,
        /^input\.(key|ready)\(/,
        /^[a-zA-Z_][a-zA-Z0-9_]*\.(begin|commit|rollback|close)\(\)/,
    ];
    let should = false;
    for (const p of needs) if (p.test(codeTrimmed)) { should = true; break; }
    if (!should) return;

    // Single-line block declarations (array:/set:/map:/table:/database:/mail: with { ... })
    // end the statement with '}' — no semicolon required.
    if (/\}\s*$/.test(codeTrimmed)) return;

    if (!trimmed.trimEnd().endsWith(';')) {
        const col = endCol(raw);
        errors.push(makeDiag(i, col, col + 1, "Missing semicolon ';' at end of statement."));
    }
}

function checkIfThen(trimmed, raw, i, errors) {
    if (!/^(if|elif|elseif)\s*\(/.test(trimmed)) return;
    if (!/\bthen\b/.test(trimmed)) {
        const col = endCol(raw);
        errors.push(makeDiag(i, col, col + 1, "Expected 'then' after if condition."));
    }
}

function checkWhileDo(trimmed, raw, i, errors) {
    if (!/^while\s*\(/.test(trimmed)) return;
    if (!/\bdo\b/.test(trimmed)) {
        const col = endCol(raw);
        errors.push(makeDiag(i, col, col + 1, "Expected 'do' after while condition."));
    }
}

function checkForDo(trimmed, raw, i, errors) {
    if (!/^for\s+/.test(trimmed)) return;
    if (!/\bdo\b/.test(trimmed)) {
        const col = endCol(raw);
        errors.push(makeDiag(i, col, col + 1, "Expected 'do' in for loop."));
    }
    if (/^for\s+[a-zA-Z_][a-zA-Z0-9_]*\s*,\s*[a-zA-Z_][a-zA-Z0-9_]*\s+in\b.*@step\b/.test(trimmed)) {
        const col = Math.max(0, raw.indexOf('@step'));
        errors.push(makeDiag(i, col, col + 5, "'@step' is not supported on key-value 'for k, v in' loops."));
    }
}

function checkFuncFiberBrace(trimmed, raw, i, errors) {
    if (!/^(func|fiber)\s/.test(trimmed)) return;
    if (!trimmed.includes('{')) {
        const col = endCol(raw);
        errors.push(makeDiag(i, col, col + 1, "Expected '{' after func/fiber signature."));
    }
}

// XCX 5.0 (S112): block keywords and closing '}' of definitions/declarations take no semicolon.
function checkBlockSemicolon(trimmed, raw, i, errors, isClosedSend) {
    if (isClosedSend) return;
    let token = null;
    let m = /(?:^|\s)(end|else)\s*;\s*$/.exec(trimmed);
    if (m) {
        token = m[1];
    } else if ((m = /\b(then|do)\s*;\s*$/.exec(trimmed))) {
        token = m[1];
    } else if (/^(?:(?:const\s+)?[a-zA-Z][a-zA-Z0-9_]*\s*:\s*[a-zA-Z][a-zA-Z0-9_]*\s*=\s*)?match\b.*;\s*$/.test(trimmed)) {
        token = 'match';
    } else if (/\}\s*;\s*$/.test(trimmed)) {
        token = '}';
    }
    if (!token) return;
    const col = endCol(raw) - 1;
    errors.push(makeDiag(i, col, col + 1,
        "Semicolon after '" + token + "' is not allowed in XCX 5.0 (S112)."));
}

function checkYieldFrom(trimmed, raw, i, errors) {
    if (!/^yield\s+from\b/.test(trimmed)) return;
    if (!/^yield\s+from\s+[a-zA-Z_][a-zA-Z0-9_]*\s*;/.test(trimmed)) {
        errors.push(makeDiag(i, 0, raw.length,
            "'yield from' must have the form: yield from <fiber_name>;"));
    }
}

function checkReservedFuncName(trimmed, raw, i, errors) {
    const m = /^func\s+(i|f|s|b)\s*\(/.exec(trimmed);
    if (!m) return;
    const col = raw.indexOf(m[1], raw.indexOf('func') + 4);
    errors.push(makeDiag(i, col, col + 1,
        "Function name '" + m[1] + "' is reserved for type casts (S114)."));
}

function checkNestedDefinition(trimmed, raw, i, errors, isNested) {
    if (!isNested) return;
    const m = /^(func|fiber)\s/.exec(trimmed);
    if (!m) return;
    const col = raw.indexOf(m[1]);
    errors.push(makeDiag(i, col, col + m[1].length,
        "Nested '" + m[1] + "' definitions inside a function or fiber body are not allowed (S115)."));
}

function checkYieldInFunc(codeTrimmed, raw, i, errors, inFunc) {
    if (!inFunc) return;
    const m = /\byield\b/.exec(codeTrimmed);
    if (!m) return;
    const col = raw.indexOf('yield');
    if (col !== -1) {
        errors.push(makeDiag(i, col, col + 5,
            "'yield' is not allowed inside a 'func' — functions run synchronously (S208)."));
    }
}

function checkHaltModifiers(trimmed, codeTrimmed, raw, i, errors) {
    if (/^on\s+halt\.alert\b/.test(codeTrimmed)) {
        const col = raw.indexOf('on');
        errors.push(makeDiag(i, col, col + 13,
            "'on halt.alert' does not exist — only 'on halt.error' and 'on halt.fatal' can be handled."));
    }
    if (/\bhalt\.(alert|error)\b.*@code\b/.test(codeTrimmed)) {
        const col = raw.indexOf('@code');
        errors.push(makeDiag(i, col, col + 5,
            "'@code' modifier is only supported on 'halt.fatal' (S118)."));
    }
    const m = /\bhalt\.fatal\s+@code\s+(-?\d+)\b/.exec(codeTrimmed);
    if (m) {
        const code = parseInt(m[1], 10);
        if (code < 1 || code > 255) {
            const col = raw.indexOf(m[1], raw.indexOf('@code'));
            errors.push(makeDiag(i, col, col + m[1].length,
                "Exit code for '@code' must be between 1 and 255 (S117)."));
        }
    }
}

// ── Semantic Token Comment Provider and Helpers ──────────────

class XcxSemanticTokensProvider {
    constructor(legend) {
        this.legend = legend;
    }

    provideDocumentSemanticTokens(document, token) {
        const builder = new vscode.SemanticTokensBuilder(this.legend);
        const lines = [];
        for (let i = 0; i < document.lineCount; i++) {
            lines.push(document.lineAt(i).text);
        }

        let i = 0;
        while (i < lines.length) {
            const lineText = lines[i];
            const trimmed = lineText.trim();

            if (trimmed === '---') {
                let foundClose = false;
                let foundInterveningStart = false;

                for (let j = i + 1; j < lines.length; j++) {
                    const nextTrimmed = lines[j].trim();
                    if (nextTrimmed === '*---') {
                        foundClose = true;
                        break;
                    }
                    if (nextTrimmed === '---') {
                        foundInterveningStart = true;
                        break;
                    }
                }

                if (foundClose && !foundInterveningStart) {
                    while (i < lines.length) {
                        const currentLineText = lines[i];
                        builder.push(
                            new vscode.Range(
                                new vscode.Position(i, 0),
                                new vscode.Position(i, currentLineText.length)
                            ),
                            'comment'
                        );
                        if (currentLineText.trim() === '*---') {
                            break;
                        }
                        i++;
                    }
                } else {
                    builder.push(
                        new vscode.Range(
                            new vscode.Position(i, 0),
                            new vscode.Position(i, lineText.length)
                        ),
                        'comment'
                    );
                }
            } else {
                const commentIdx = getCommentStartIndex(lineText);
                if (commentIdx !== -1) {
                    builder.push(
                        new vscode.Range(
                            new vscode.Position(i, commentIdx),
                            new vscode.Position(i, lineText.length)
                        ),
                        'comment'
                    );
                }
            }
            i++;
        }

        return builder.build();
    }
}

function getCommentStartIndex(line) {
    let inStr = false;
    for (let i = 0; i < line.length - 2; i++) {
        if (line[i] === '"') {
            let escape = false;
            let checkIdx = i - 1;
            while (checkIdx >= 0 && line[checkIdx] === '\\') {
                escape = !escape;
                checkIdx--;
            }
            if (!escape) {
                inStr = !inStr;
            }
        }
        if (!inStr && line[i] === '-' && line[i + 1] === '-' && line[i + 2] === '-') {
            return i;
        }
    }
    return -1;
}

// ── Hover documentation ──────────────────────────────────────

function xcxDoc(signature, description) {
    const ms = new vscode.MarkdownString();
    ms.appendCodeblock(signature, 'xcx');
    ms.appendText(description);
    return ms;
}

const XCX_HOVER_DOCS = {
    // keywords
    'func': xcxDoc('func name(s: param -> i) { ... }',
        'Function declaration. Parameters are "type: name". The "-> type" part declares the return type; without it the function returns nothing.'),
    'fiber': xcxDoc('fiber name(json: req -> json) {\n    yield value;\n}',
        'Fiber (coroutine) declaration. Instantiate with "fiber:TYPE: f = name(args);" and consume with .next(), .run() or "for x in f". "yield from subFiber;" delegates to a sub-fiber.'),
    'const': xcxDoc('const i: NAME = 42;',
        'Constant declaration. Type is required: i, f, s, b (or int, float, str, bool).'),
    'serve': xcxDoc('serve: api {\n    port = 8080,\n    host = "0.0.0.0",\n    workers = 4,\n    max_body = 10485760,\n    before = [log_request],\n    routes = [\n        "GET /api/items" :: handle_get @before(check_auth)\n    ]\n}',
        'HTTP server block — terminal statement (S401 if followed by code). Routes map "METHOD /path" to handler fibers (json: req -> json). Every request runs on an isolated snapshot of initial globals.'),
    'include': xcxDoc('include "module.xcx";\ninclude "module.xcx" as alias;',
        'Import another XCX module into the current namespace. With "as alias" all imported names are prefixed with the alias.'),
    'yield': xcxDoc('yield value;\nyield;\nyield from subFiber;',
        'Suspend a fiber and produce a value (typed fibers; bare yield; is S209). Bare "yield;" for void fibers. "yield from" delegates yielding to a sub-fiber. Forbidden inside func (S208).'),
    'from': xcxDoc('random.choice from my_set;\nyield from sub_fiber;',
        'Keyword used by "random.choice from <collection>" and "yield from <fiber>" (delegation).'),
    'end': xcxDoc('if (x) then\n    ...\nend',
        'Closes if/while/for/match/on halt blocks. Must not be followed by a semicolon in XCX 5.0 (S112).'),
    'match': xcxDoc('match value\n    when "GET" | "HEAD"   yield net.respond(200, data);\n    when 1,,10            >! "range";\n    when x if (x > 0)     >! s(x);\n    else                  >! "other";\nend',
        'Pattern matching statement or expression initializer. Evaluates the matched value once; first matching when arm wins. Declaration initializers require else or an unguarded alias (S113).'),
    'when': xcxDoc('when "a" | "b"   ...\nwhen 1,,10       ...\nwhen x if (x > 0)',
        'Pattern arm inside a match block. Supports literals, | alternatives, inclusive integer ranges (start,,end), alias bindings, and optional if (guard) conditions.'),
    'on': xcxDoc('on halt.error as e;\n    ...\nend\non halt.fatal;\n    ...\nend',
        'Recovery / cleanup arm placed at the tail of a fiber body. on halt.error recovers from runtime halts and built-in errors; on halt.fatal runs cleanup before termination. return is forbidden inside arms.'),
    'if': xcxDoc('if (x > 0) then\n    ...\nend',
        'Conditional. The block opens with "then" and closes with "end". Alternative branches: elif (or elseif) and else.'),
    'elif': xcxDoc('elif (cond) then\n    ...',
        'Else-if branch of an if statement (alias: elseif).'),
    'else': xcxDoc('else\n    ...', 'Final branch of an if or match block. Must not be followed by a semicolon (S112).'),
    'while': xcxDoc('while (n > 0) do\n    ...\nend',
        'Loop — the body opens with "do" and closes with "end".'),
    'for': xcxDoc('for i in 0 to n do\n    ...\nend\nfor item in collection do\n    ...\nend\nfor k, v in json_or_map do\n    ...\nend',
        'Iteration. Inclusive numeric range ("in start to end" with optional "@step n"), collection/fiber iteration (fibers yield only yielded values), or key-value iteration ("for k, v in") over JSON objects and maps.'),
    'to': xcxDoc('for i in 0 to n do', 'Upper bound of a numeric for range — inclusive.'),
    'in': xcxDoc('for item in collection do', 'Iteration keyword of for loops (ranges, collections, fibers, and key-value maps/JSON).'),
    'break': xcxDoc('break;', 'Exit the enclosing while/for loop immediately (fibers are closed automatically).'),
    'continue': xcxDoc('continue;', 'Skip to the next iteration of the enclosing loop.'),
    'return': xcxDoc('return value;\nreturn;', 'Return a value from a func or typed fiber (S210 if any normal path lacks a return), or leave a void func/fiber. Forbidden inside on halt arms.'),
    'as': xcxDoc('net.request { ... } as resp;\napp.insert(users, name = "A") as saved;\non halt.error as e;\ninclude "m.xcx" as alias;',
        'Binds the result of block/DB operations, binds the error message in on halt arms, or names an included module alias.'),
    'EMPTY': xcxDoc('rows = [EMPTY]',
        'Empty placeholder literal — used for empty collections, e.g. table rows or map data.'),
    // types
    'json': xcxDoc('json: resp <<< {"status": "ok"} >>>;',
        'JSON value type. Inline literals use raw blocks <<< ... >>>; parse strings with json.parse(). Methods: .set (returns receiver), .get, .bind, .delete, .exists, .push, .inject, .keys, .size, .first, .toStr. Preserves null ("null" via .type()).'),
    'date': xcxDoc('date: d = date("2026-01-01");',
        'Date/time type. Create with date.now() or date(str [, format]) (S116 on invalid literal, R411 on invalid runtime string). Supports day arithmetic and exposes .year, .month, .day, .hour, .minute, .second, .ms; format with .format(...).'),
    'array': xcxDoc('array:i: a {1, 2, 3}',
        'Homogeneous array with element type i, f, s, b, json or mail (or full type names). Iterate with "for x in a"; access with .get(idx), .size(), .slice(s, e), .toJson().'),
    'set': xcxDoc('set:N: r {1,,10}',
        'Set with domain N, Z, Q, S, B or C. Numeric domains support ranges {start,,end} and "@step". Operations: UNION, INTERSECTION, DIFFERENCE, SYMMETRIC_DIFFERENCE. Methods: .add, .remove, .contains.'),
    'map': xcxDoc('map: m {\n    schema = [s <-> i]\n    data = ["key" :: 1]\n}',
        'Key-value map with a typed schema "keyType <-> valueType" (bare map: infers types from initializer). Keys are matched verbatim. Methods: .get, .contains, .insert, .remove, .keys, .values, .toJson.'),
    'table': xcxDoc('table: users {\n    columns = [\n        id :: i @auto @pk,\n        name :: s\n    ]\n    rows = [EMPTY]\n}',
        'In-memory table with typed columns. Methods: .where, .join, .insert, .add (supports named args), .update, .delete, .count, .get, .show, .toJson. Tables with @pk can sync to a database.'),
    'database': xcxDoc('database: app {\n    engine = "sqlite",\n    path = "data.db"\n}',
        'SQLite database connection (options: engine, path, timeout, readonly). Operations: .sync, .drop, .has, .fetch, .insert, .push, .save, .remove, .truncate, .exec, .query, .queryRaw, .begin, .commit, .rollback, .close, .isOpen.'),
    'mail': xcxDoc('mail: out {\n    host = "smtp.example.com",\n    port = 587,\n    user = env.get("SMTP_USER"),\n    pass = env.get("SMTP_PASS"),\n    from = "noreply@example.com",\n    allow = ["example.com"]\n}',
        'SMTP mailer type (out.send { ... };) and built-in template module (mail.escape, mail.render, mail.render_text).'),
    // set domains
    'N': xcxDoc('set:N: r {1,,10}', 'Set domain: naturals.'),
    'Z': xcxDoc('set:Z: r {-5,,5}', 'Set domain: integers.'),
    'Q': xcxDoc('set:Q: r {0.5,,9.5}', 'Set domain: rationals (floats).'),
    'S': xcxDoc('set:S: s {"a", "b"}', 'Set domain: strings.'),
    'B': xcxDoc('set:B: s {true, false}', 'Set domain: booleans.'),
    'C': xcxDoc('set:C: s {"A",,"Z"}', 'Set domain: characters.'),
    // built-in modules
    'net': xcxDoc('json: resp = net.get(url);\nyield net.respond(200, body);',
        'HTTP networking. Requests: net.get, net.post, net.put, net.delete or net.request { method, url, headers, body, timeout, binary } as resp;. Handlers answer with "yield net.respond(status, body [, headers])".'),
    'store': xcxDoc('store.write("file.txt", data);\ns: txt = store.read("file.txt");',
        'File I/O module: .read (recoverable halt.error on read failure), .write, .append, .delete, .list, .mkdir, .isDir, .exists, .size, .glob, .zip, .zipFiles, .unzip.'),
    'crypto': xcxDoc('s: hash = crypto.hash(password, "argon2");',
        'Hashing and tokens: crypto.hash(data, "argon2" | "bcrypt" | "sha256" | "base64_encode" | "base64_decode"), crypto.verify(input, hash, algo), crypto.token(bytes).'),
    'env': xcxDoc('s: val = env.get("HOME");\narray:s: args = env.args();',
        'Environment and CLI. env.get raises halt.error if the variable is not set; env.args returns CLI arguments (excluding runner options; use -- to pass through XCX flags).'),
    'input': xcxDoc('s: k = input.key();\ns: k = input.key() @wait;',
        'Raw keyboard input. input.key() is non-blocking (empty string when no key), with "@wait" it blocks; input.ready() checks the buffer. Requires ".terminal !raw".'),
    'perf': xcxDoc('i: t = perf.ms();',
        'Monotonic performance timers — elapsed time since VM start: perf.ms(), perf.us(), perf.ns().'),
    'random': xcxDoc('i: n = random.int(1, 100);\nf: x = random.float(0.0, 1.0);\ni: p = random.choice from my_set;',
        'Randomness. Ranges are inclusive and accept "@step"; random.choice picks an element from a non-empty set or array (halt.error if empty).'),
    'halt': xcxDoc('halt.alert >! "warning";\nhalt.error >! "error";\nhalt.fatal @code 2 >! "fatal";',
        'Error signaling. alert logs and continues; error unwinds to the nearest matching on halt.error arm (or exits 1); fatal terminates the VM (supports @code 1..255; caught at serve: request boundary as 500).'),
    'terminal': xcxDoc('.terminal !raw;\n.terminal !move x y;\n.terminal !write expr;',
        'Terminal control directives: !clear, !exit, !raw, !normal, !cursor on|off, !move x y, !write expr, !run "file.xcx".'),
    // operators
    'AND': xcxDoc('if (arr.size() > 0 AND arr.get(0) == 5) then ... end',
        'Short-circuit logical AND (alias: &&). Both operands must be bool.'),
    'OR': xcxDoc('if (a OR b) then ... end',
        'Short-circuit logical OR (alias: ||). Both operands must be bool.'),
    'NOT': xcxDoc('if (NOT ok) then ... end',
        'Logical negation (alias: !!). Operand must be bool.'),
    'HAS': xcxDoc('if (name HAS "Pro") then ... end',
        'Substring search operator — returns true if left string contains right string.'),
    // column attributes / decorators (word after @)
    'pk': xcxDoc('id :: i @auto @pk', 'Primary key column attribute. Required for db .save (upsert).'),
    'auto': xcxDoc('id :: i @auto', 'Auto-generated (auto-increment) column attribute.'),
    'unique': xcxDoc('email :: s @unique', 'Unique-constraint column attribute.'),
    'optional': xcxDoc('phone :: s @optional', 'Column may be SQL NULL (defaults on typed read; preserved as null in queryRaw).'),
    'default': xcxDoc('active :: b @default(true)', 'Column default-value attribute in SQL.'),
    'fk': xcxDoc('user_id :: i @fk(users.id)', 'Foreign-key attribute pointing at another table column.'),
    'step': xcxDoc('for i in 0 to n @step 2 do\nset:N: r {0,,100 @step 2}',
        'Step modifier for ranges (for loops, set ranges, random ranges).'),
    'wait': xcxDoc('@wait 500;\ns: k = input.key() @wait;',
        'Synchronous delay in milliseconds; after input.key() it blocks until a key is pressed.'),
    'code': xcxDoc('halt.fatal @code 2 >! "missing config";',
        'Exit code modifier for halt.fatal (integer 1–255; S117 if literal out of range, S118 on non-fatal halt).'),
    'before': xcxDoc('before = [log_request]\n"GET /users" :: handle_users @before(check_auth)',
        'Middleware hook modifier on serve: routes (@before(h1, h2)) or global server config (before = [...]).'),
};

// Primitive type docs — only shown when the word sits in a type position,
// so a variable named "i" or "count" in a loop never triggers them.
const TYPE_CONTEXT_DOCS = {
    'i': xcxDoc('i: x = 5;', 'Integer primitive type (short form of int). Cast with i(value).'),
    'f': xcxDoc('f: x = 3.14;', 'Float primitive type (short form of float). Cast with f(value).'),
    's': xcxDoc('s: name = "XCX";', 'String primitive type (short form of str). Cast with s(value).'),
    'b': xcxDoc('b: ok = true;', 'Boolean primitive type (short form of bool). Cast with b(value) — false only for boolean false.'),
    'int': xcxDoc('int: x = 5;', 'Integer primitive type — interchangeable with i in all declaration, schema, param and cast positions.'),
    'float': xcxDoc('float: x = 3.14;', 'Float primitive type — interchangeable with f in all declaration, schema, param and cast positions.'),
    'str': xcxDoc('str: name = "XCX";', 'String primitive type — interchangeable with s in all declaration, schema, param and cast positions.'),
    'bool': xcxDoc('bool: ok = true;', 'Boolean primitive type — interchangeable with b in all declaration, schema, param and cast positions.'),
};

// Operators are checked by position on the line (longest first).
const OPERATOR_DOCS = new Map([
    ['<->', xcxDoc('schema = [s <-> i]', 'Map schema separator: key type <-> value type.')],
    ['<=>', xcxDoc('a <=> b', 'Bridge operator (alternative bridge form).')],
    ['>!', xcxDoc('>! "Hello " + name;',
        'Output operator — prints to the terminal with a trailing newline. Also used by halt.alert / halt.error / halt.fatal to emit their message.')],
    ['>?', xcxDoc('>? var;', 'Input operator — reads a value from stdin into a previously declared variable.')],
    ['->', xcxDoc('func f(s: x -> i) { ... };\n.where(row -> row.age > 18)',
        'Declares the return type in func/fiber signatures; also introduces lambda expressions (e.g. in .where).')],
    ['::', xcxDoc('"GET /api/items" :: handle_get;\nschema = [s <-> i], data = ["key" :: 1]',
        'Pairing operator — binds routes to handlers and map/inject keys to values.')],
    ['++', xcxDoc('i: combined = 48 ++ 77;', 'Integer digit concatenation: 48 ++ 77 gives 4877.')],
    [',,', xcxDoc('set:N: r {1,,10};', 'Range separator in set literals — inclusive on both ends; combine with @step.')],
]);

function isTypeContext(line, range) {
    const before = line.slice(0, range.start.character);
    const after = line.slice(range.end.character);
    if (/^\s*\(/.test(after)) return true;                       // cast: i(...)
    if (/^:/.test(after) && (/^\s*$/.test(before) || /[(,]\s*$/.test(before) ||
        /\bconst\s+$/.test(before) || /\bfiber\s+$/.test(before) || /:\s*$/.test(before))) {
        return true;                                             // declaration / param: i: x
    }
    if (/->\s*$/.test(before)) return true;                      // return type: -> i
    if (/::\s*$/.test(before)) return true;                      // table column: id :: i
    return false;
}

class XcxHoverProvider {
    provideHover(document, position) {
        if (document.languageId !== 'xcx') return null;
        const line = document.lineAt(position.line).text;

        const wordRange = document.getWordRangeAtPosition(position);
        if (wordRange) {
            const word = document.getText(wordRange);
            const doc = XCX_HOVER_DOCS[word] ||
                (TYPE_CONTEXT_DOCS[word] && isTypeContext(line, wordRange)
                    ? TYPE_CONTEXT_DOCS[word] : null);
            if (doc) return new vscode.Hover(doc, wordRange);
        }

        for (const [op, doc] of OPERATOR_DOCS) {
            let idx = line.indexOf(op);
            while (idx !== -1) {
                if (position.character >= idx && position.character < idx + op.length) {
                    const range = new vscode.Range(position.line, idx, position.line, idx + op.length);
                    return new vscode.Hover(doc, range);
                }
                idx = line.indexOf(op, idx + 1);
            }
        }
        return null;
    }
}

// ── Document symbols (Outline) ───────────────────────────────

class XcxDocumentSymbolProvider {
    provideDocumentSymbols(document) {
        const symbols = [];
        const lines = document.getText().split('\n');
        const blockComments = getBlockCommentMask(lines);

        for (let i = 0; i < lines.length; i++) {
            if (blockComments[i]) continue;

            const line = stripComment(lines[i]);

            // func/fiber declarations (name immediately followed by '(' — not fiber instances)
            let m = /^[ \t]*(?:func|fiber)(?::[a-zA-Z][a-zA-Z0-9_]*)?[ \t]+([a-zA-Z_][a-zA-Z0-9_]*)[ \t]*(?=\()/.exec(line);
            if (m) {
                symbols.push(makeSymbol(lines[i], i, m[0], m[1], vscode.SymbolKind.Function));
                continue;
            }
            // const declarations
            m = /^[ \t]*const[ \t]+(?:[a-zA-Z][a-zA-Z0-9_]*[ \t]*:[ \t]*)?([a-zA-Z_][a-zA-Z0-9_]*)/.exec(line);
            if (m) {
                symbols.push(makeSymbol(lines[i], i, m[0], m[1], vscode.SymbolKind.Constant));
                continue;
            }
            // structural blocks: serve / database / table / map / mail (name followed by '{')
            m = /^[ \t]*(serve|database|table|map|mail)[ \t]*:[ \t]*([a-zA-Z_][a-zA-Z0-9_]*)[ \t]*(?=\{|\r?$)/.exec(line);
            if (m) {
                const kind = m[1] === 'serve' ? vscode.SymbolKind.Module
                    : (m[1] === 'database' || m[1] === 'mail') ? vscode.SymbolKind.Object
                        : vscode.SymbolKind.Struct;
                symbols.push(makeSymbol(lines[i], i, m[0], m[2], kind));
            }
        }
        return symbols;
    }
}

function makeSymbol(rawLine, lineIdx, matched, name, kind) {
    // All symbol regexes end with the name (or a zero-width lookahead after it),
    // so the name always ends at the end of the match.
    const nameStart = matched.length - name.length;
    return new vscode.DocumentSymbol(
        name,
        '',
        kind,
        new vscode.Range(lineIdx, 0, lineIdx, rawLine.length),
        new vscode.Range(lineIdx, nameStart, lineIdx, nameStart + name.length)
    );
}

module.exports = { activate, deactivate };