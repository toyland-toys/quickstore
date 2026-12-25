/* eslint-env node */
// Prints words shown in the seller app that aren't in backend/labels/app.json.
// Add the ones people read to that file, then run backend/labels/build.py.
// Icon names and examples such as "DIWALI10" can be ignored.
const ts = require('typescript'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const known = new Set(JSON.parse(fs.readFileSync(path.join(root, '../backend/labels/app.json'), 'utf8')));
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.tsx?$/.test(p) && !/admin|\+html/.test(p)) files.push(p);
  }
})(path.join(root, 'app'));
files.push(...['components', 'utils'].flatMap(d => fs.readdirSync(path.join(root, 'src', d)).filter(f => /\.tsx?$/.test(f)).map(f => path.join(root, 'src', d, f))), path.join(root, 'src/orderStatus.ts'));
const PROPS = new Set(['label', 'placeholder', 'title', 'sub', 'empty', 'error', 'text']);
const seen = new Set();
for (const file of files) {
  const src = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const add = (raw) => {
    const s = raw.trim().replace(/\s+/g, ' ').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    if (!/[a-z]{2}/i.test(s.replace(/\{\d\}/g, '')) || known.has(s) || seen.has(s) || /^[a-z-]+$|https?:/.test(s)) return;
    seen.add(s); console.log(`${path.relative(root, file)}: ${s}`);
  };
  const read = (n) => {
    if (!n) return;
    if (ts.isParenthesizedExpression(n) || ts.isJsxExpression(n)) read(n.expression);
    else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) add(n.text);
    else if (ts.isTemplateExpression(n)) add(n.head.text + n.templateSpans.map((s, i) => `{${i}}${s.literal.text}`).join(''));
    else if (ts.isConditionalExpression(n)) { read(n.whenTrue); read(n.whenFalse); }
    else if (ts.isBinaryExpression(n)) { read(n.left); read(n.right); }
  };
  (function visit(n) {
    if (ts.isJsxElement(n) && n.openingElement.tagName.getText() === 'Text' && !n.openingElement.attributes.properties.some(p => p.name && p.name.getText() === 'raw')) {
      let text = '', i = 0;
      for (const c of n.children) {
        if (ts.isJsxText(c)) text += /^\s*\n\s*$/.test(c.text) ? '' : c.text.replace(/\s*\n\s*/g, ' ');
        else if (ts.isJsxExpression(c) && c.expression) { read(c); text += `{${i++}}`; }
        else { add(text); text = ''; }
      }
      add(text);
    }
    if (ts.isJsxAttribute(n) && PROPS.has(n.name.getText())) read(n.initializer);
    if (ts.isPropertyAssignment(n) && PROPS.has(n.name.getText())) read(n.initializer);
    if (ts.isCallExpression(n) && /^(notify|confirmAction|t|setErr)$/.test(n.expression.getText())) n.arguments.forEach(read);
    ts.forEachChild(n, visit);
  })(src);
}
