'use strict';
// The files in core are copied from src/core by scripts/sync-plugin.js.
// Change them there, because an installed plugin can only use its own folder.
require('./core/cli').main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });
