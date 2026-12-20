const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class Position {
    constructor(line, character) { Object.assign(this, { line, character }); }
}
class Range {
    constructor(start, end) { Object.assign(this, { start, end }); }
}
class Diagnostic {
    constructor(range, message, severity) { Object.assign(this, { range, message, severity }); }
}
class MarkdownString {
    appendCodeblock() {}
    appendText() {}
}
const vscode = {
    Position, Range, Diagnostic, MarkdownString,
    DiagnosticSeverity: { Error: 0, Warning: 1 },
    workspace: { getConfiguration: () => ({ get: () => true }) }
};
const context = { require: () => vscode, module: { exports: {} } };
const extension = fs.readFileSync(path.join(__dirname, '..', 'extension.js'), 'utf8');
vm.runInNewContext(extension + '\nmodule.exports.validateDocument = validateDocument;', context);

function lint(source) {
    let diagnostics;
    context.module.exports.validateDocument(
        { languageId: 'xcx', uri: 'test', getText: () => source },
        { set: (_, result) => { diagnostics = result; } }
    );
    return Array.from(diagnostics);
}

const valid = {
    'multiline raw JSON': 'json: data <<< {\n "value": "a",\n "nested": {"x": 1}\n} >>>;',
    'raw content is not code': 'json: data <<< {\n "text": "if (a) --- <<<",\n "more": "yield"\n} >>>;',
    'multiline strings': 's: csv = "name,value\n---a,1\nb,2";',
    'delimiters in strings': 's: text = "<<< >>> { [ ( ---";',
    'method continuation': 'table: rows = yield db.fetch(items)\n --- comment\n .where(id > 0)\n .where(active == true);',
    'arithmetic continuation': '>! "total: " \n + s(1)\n + s(2);',
    'multiline call': 'json: result = yield db.queryRaw(\n "select ?",\n [id]\n);',
    'grouped condition': 'if (a == 1 AND\n b == 2) then\n >! "ok";\nend',
    'CRLF input': 'json: data <<< {\r\n "x": 1\r\n} >>>;\r\n',
    'commented invalid code': '---\nif (a)\njson: bad <<<\n*---\ni: x = 1;',
    'request builder': 'net.request {\n url = "https://example.com"\n} as resp;',
    'one-line request builder': 'net.request { url = "https://example.com" } as resp;',
    'send builder': 'yield mailer.send {\n to = "test@example.com"\n};'
};
for (const [name, source] of Object.entries(valid)) {
    test(name, () => assert.deepEqual(lint(source), []));
}

const invalid = [
    ['ordinary missing semicolon', 'i: x = 1', /Missing semicolon/, 0],
    ['missing semicolon after raw JSON', 'json: data <<< {\n "x": 1\n} >>>', /Missing semicolon/, 2],
    ['missing semicolon after multiline call', 'json: r = yield db.queryRaw(\n "select 1"\n)', /Missing semicolon/, 2],
    ['missing semicolon after chain', 'table: rows = yield db.fetch(items)\n .where(id > 0)', /Missing semicolon/, 1],
    ['missing semicolon after multiline string', 's: csv = "a\nb"', /Missing semicolon/, 1],
    ['unclosed raw JSON', 'json: data <<< {\n "x": 1', /Unclosed JSON block/, 0],
    ['unexpected raw closer', '>>>;', /Unexpected/, 0],
    ['forbidden block semicolon', 'if (a) then\nend;', /S112/, 1],
    ['reserved function name', 'func i() {\n}', /S114/, 0],
    ['yield in synchronous function', 'func f1() {\n yield 1;\n}', /S208/, 1],
    ['multiline yield in synchronous function', 'func f1() {\n yield call(\n 1\n );\n}', /S208/, 1]
];
for (const [name, source, message, line] of invalid) {
    test(name, () => {
        const diagnostics = lint(source);
        assert.ok(diagnostics.some(d => message.test(d.message) && d.range.start.line === line),
            JSON.stringify(diagnostics));
    });
}
