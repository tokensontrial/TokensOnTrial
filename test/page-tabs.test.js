'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '../src/core/page', f), 'utf8');

test('Step by step comes first, and the last run is part of Over time', () => {
  const html = read('index.html'), tabs = [...html.matchAll(/id="tab-(\w+)"[^>]*>([^<]+)</g)].map(m => [m[1], m[2]]);
  assert.deepEqual(tabs.map(t => t[1]), ['Step by step', 'Over time', 'Log', 'Trim', 'Tools', 'Settings']);
  assert.deepEqual([...html.matchAll(/id="p-(\w+)" role="tabpanel"/g)].map(m => m[1]), tabs.map(t => t[0]));
  assert.ok(read('more.js').includes(`const TABS = [${tabs.map(t => `'${t[0]}'`).join(', ')}]`), 'the arrow keys follow the same order');
  const time = html.slice(html.indexOf('id="p-time"'), html.indexOf('id="p-log"'));
  for (const id of ['recent', 'last', 'online', 'earlier', 'longer', 'share1', 'daily', 'how']) assert.ok(time.includes(`id="${id}"`), id);
  assert.ok(!/Last run tab/.test(html + read('more.js') + read('page.js')));
});
