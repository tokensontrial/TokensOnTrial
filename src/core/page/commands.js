'use strict';
// Every command, with what it does and where this page does the same. The few
// that need a conversation use Claude Desktop's own links, which open a new Code
// session with the command typed in. The person sends it.
const COMMANDS = [
  ['bloat-audit', 'Shows what loads when a session opens, biggest first', ['trim', 'loads']],
  ['trim-suggester', 'Shortens a CLAUDE.md or skill file, keeping every rule', ['trim', 'claude']],
  ['hide-or-cut', 'Hides skills you never use, and cuts sections you pick', ['trim', 'own']],
  ['duplicate-finder', 'Finds rules that load twice', ['tools', 'repeats']],
  ['description-tuner', 'Shortens a skill’s description, and tests that it still starts when it should'],
  ['connector-check', 'Finds connectors that load but are never used', ['tools', 'connectors']],
  ['ticket-sorter', 'Splits a long ticket file, so Claude reads only the current ones', ['tools', 'tickets']],
  ['trial-runner', 'Runs the same small tasks before and after a trim'],
  ['better-habits', 'Finds habits that cost more than they need to', ['trim', 'habits']],
  ['try-settings', 'Shows what past sessions would have cost with other limits', ['trim', 'replay']],
  ['usage-report', 'Shows tokens over time, and what trims saved', ['time', 'share1']],
  ['share-stats', 'Keeps a page on your own website with your numbers'],
  ['history-settings', 'Sets how long the history is kept', ['settings', 'keeping']],
  ['undo', 'Puts a trim back', ['trim', 'past']],
  ['update', 'Looks for a newer version of the plugin and installs it', ['settings', 'version']],
];
const desktopLink = (text, folder) => `claude://code/new?q=${encodeURIComponent(text)}${folder ? `&folder=${encodeURIComponent(folder)}` : ''}`;
if (typeof module !== 'undefined') module.exports = { COMMANDS, desktopLink };
