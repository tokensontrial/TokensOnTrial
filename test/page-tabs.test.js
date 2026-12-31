'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '../src/core/page', f), 'utf8');

test('Step by step and Over time share the first tab, with the lists above both', () => {
  const html = read('index.html'), tabs = [...html.matchAll(/id="tab-(\w+)"[^>]*>([^<]+)</g)].map(m => [m[1], m[2]]);
  assert.deepEqual(tabs.map(t => t[1]), ['Your tokens', 'Log', 'Trim', 'Tools', 'Settings']);
  assert.deepEqual([...html.matchAll(/id="p-(\w+)" role="tabpanel"/g)].map(m => m[1]), tabs.map(t => t[0]));
  assert.ok(read('more.js').includes(`const TABS = [${tabs.map(t => `'${t[0]}'`).join(', ')}]`), 'the arrow keys follow the same order');
  const at = s => { const i = html.indexOf(s); assert.ok(i > 0, s); return i; }, order = ['</nav>', '<main', 'id="place"', 'id="pick"', 'id="count"', 'id="p-use"', 'id="p-walk"', 'id="stack"', 'id="walkPage"', 'class="walkTotal"', 'walkNext', 'class="graph"', 'id="p-time"', 'id="recentSpan"', 'id="recentParts"'].map(at);
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'this is also the order on a phone, and the buttons come before the graph');
  const time = html.slice(html.indexOf('id="p-time"'), html.indexOf('id="p-log"'));
  for (const id of ['recent', 'last', 'online', 'earlier', 'longer', 'spanParts', 'share1', 'daily', 'how']) assert.ok(time.includes(`id="${id}"`), id);
  assert.ok(!/<details[^>]*>(?:(?!<\/details>)[\s\S])*id="recentParts"/.test(html), 'the breakdown isn’t behind a click');
  for (const f of ['more.js', 'page.js', 'walk.js', 'stack.js']) assert.ok(!/showTab\('(?:walk|time)'\)/.test(read(f)), `${f} opens a tab that’s gone`);
  assert.ok(!/Last run tab/.test(html + read('more.js') + read('page.js')));
});
