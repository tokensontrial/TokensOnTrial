---
name: undo
description: Use when a trim made by Tokens On Trial should be reversed.
argument-hint: "[change id]"
disable-model-invocation: true
---

# Undo

Restore what a trim changed, from the copy saved before it was made.

## Steps

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" history`. Look only at changes with `undone` null.
2. If `$ARGUMENTS` names a change, use it. If only one is left for this project, use that. Otherwise list the last five with date, what changed and tokens saved, ask which one, then end your turn and wait.
3. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" undo <id>`.
4. Say which files were restored, and that new sessions will load the original text. Add that `/tokens-on-trial:stats-page` lists every change with an Undo button.

## If a file has changed since the trim

The script leaves that file alone and lists it in `leftAlone`, with the path of the saved original. Then:

1. Compare the saved original with the file as it is now.
2. Show the trimmed passage as it was, and offer to put back only that and keep the newer edits. End your turn and wait.
3. After a yes, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" newfile`, and write a plan to the path it prints: `{ "title": "Trim put back", "putsBack": "<id of the trim>", "edits": [ { "file": "CLAUDE.md", "old": "trimmed wording now in the file", "new": "original wording, copied from the saved file" } ] }`. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" apply --plan <file>`, check its diff, then run it again with `--code <code>`. The same yes covers it if the diff changes only that passage. Say the passage is back and the newer edits are kept.

Never overwrite newer edits, and never rebuild the original from memory. If the saved copy is missing, say so and check whether the project's git history has the file.
