---
name: better-habits
description: Use when the user asks which of their habits waste tokens, whether they use a bigger model than a job needs, or for a CLAUDE.md or AGENTS.md rule that saves tokens.
argument-hint: "[habit]"
disable-model-invocation: true
---

# Better habits

Find ways of working that cost more than they needed to in the last 30 days here, and offer a rule for the project's instruction file. It reads the logs on this computer and uses no tokens beyond this chat.

## Steps

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" habits`.
2. If the list is empty, say that nothing stands out and stop.
3. For each habit, give the title, `found`, the cost, and `savesAtMost` if it's there. Say "at most" with every saving. Then give its `tip`. If `alreadyIn` is there, say the rule is already in that file.
4. For each habit with a `rule` that isn't added yet, show the rule word for word and say about how many tokens it adds to each session (`ruleAddsPerSession`). Recommend the one that costs the most. Ask which ones to add, then end your turn and wait.
5. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" habits --add small-chats,breaks` with the ids they picked. Nothing changes yet. Show the diff. After a yes, run it again with `--code <code>`.
6. Say that new sessions in this project read the rule, and that `/tokens-on-trial:undo` takes it out again.

## Facts to get right

- A rule is guidance. Claude usually follows it, but isn't forced to. No rule can change the model of a chat: only the user can, with `/model`.
- Changing model in the middle of a chat pays for the whole chat again, so the time to switch is before the first message.
- `savesAtMost` assumes the smaller model would have needed the same steps. Without that figure, only the cost is known, not the saving.
- The rule goes in the file Claude Code reads here: `CLAUDE.md`, or `AGENTS.md` where the project uses that. Other people on the project read it too.
