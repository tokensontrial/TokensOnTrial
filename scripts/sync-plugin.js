'use strict';
// Copies the shared core into the plugin, which has to hold everything it uses.
const fs = require('fs'), path = require('path');
const from = path.join(__dirname, '..', 'src', 'core'), to = path.join(__dirname, '..', 'plugin', 'scripts', 'core');
fs.rmSync(to, { recursive: true, force: true });
fs.cpSync(from, to, { recursive: true });
