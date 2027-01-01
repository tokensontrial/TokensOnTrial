'use strict';
// The files in core are copied from src/core by scripts/sync-plugin.js.
// Change them there, because an installed plugin can only use its own folder.
// In an online chat the hooks only see to it that its tokens get counted. This
// one has nothing to do on a computer, so it ends before anything is loaded.
if (process.argv[2] === 'said' && process.env.CLAUDE_CODE_REMOTE !== 'true') process.exit(0);
require('./core/cli').main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });
