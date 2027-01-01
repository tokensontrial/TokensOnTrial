'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), { remove, oneByOne } = require('../src/core/remove');
test('remove: files and folders go, also under a name with a letter like é, and a link’s target stays', () => {
  for (const go of [remove, oneByOne]) {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-rm-')), top = path.join(base, 'Zoë’s'), deep = path.join(top, 'a', 'b'), f = path.join(deep, 'x.txt'), keep = path.join(base, 'keep'); fs.mkdirSync(deep, { recursive: true }); fs.mkdirSync(keep); fs.writeFileSync(path.join(keep, 'k.txt'), 'k'); fs.writeFileSync(f, 'x', { mode: 0o444 });
    try { fs.symlinkSync(keep, path.join(top, 'link'), 'junction'); } catch { /* not allowed on this computer */ }
    assert.throws(() => go(top), /folder|directory/i); assert.throws(() => go(path.join(base, 'none')), { code: 'ENOENT' }); go(path.join(base, 'none'), { force: true });
    go(f, { force: true }); assert.ok(!fs.existsSync(f)); go(top, { recursive: true, force: true }); assert.ok(!fs.existsSync(top)); assert.ok(fs.existsSync(path.join(keep, 'k.txt')));
  }
});
test('remove: nothing in the core deletes in the way that can silently fail', () => { const d = path.join(__dirname, '../src/core'); for (const f of fs.readdirSync(d).filter(f => f.endsWith('.js') && f !== 'remove.js')) assert.ok(!/fs\.(?:rmSync|cpSync|promises)/.test(fs.readFileSync(path.join(d, f), 'utf8')), f); });
