---
name: duplicate-finder
description: Use when the same rules may be written in more than one CLAUDE.md, rules or skill file.
argument-hint: "[project folder]"
disable-model-invocation: true
---

# Duplicate finder

Find instructions that load twice, and keep one copy.

## Steps

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" duplicates`. For another folder, add `--project "<folder>"`. `wordForWord` holds passages that match exactly. One with `keepBoth` is no spare copy, and `keepBoth` says why. One with `check` has its copies under different headings, where the same words can mean different things, such as a step listed under both Staging and Production. `filesRead` lists every file it read.
2. Read the files in `filesRead` yourself for rules that say the same thing in different words. Read the project's own skills too, in `.claude/skills`.
3. Sort what you find into these groups:
   - **Same:** identical meaning. Suggest removing one copy.
   - **Partly the same:** one copy has an extra detail. Suggest one merged rule that keeps it.
   - **Same words, another place:** every one with `check`. Read both places. If the heading changes what the rule applies to, both stay, so put it under Kept on purpose. If it plainly means the same in both, put it under Same and name both headings, so the user can see where it goes from.
   - **Conflicting:** they disagree. Suggest nothing, and ask which one is right.
   - **Kept on purpose:** every one with `keepBoth`, and any reworded pair where one copy is personal and the other isn't. The personal copy covers the user's other projects, so both stay.
4. Show the **Same** and **Partly the same** ones as one numbered list: both copies with file and line, the copy to keep, and the estimated tokens saved. After it, show the conflicts as questions, and the ones kept on purpose in one line each, without numbers. Start with the list itself. A total goes last, if anywhere: it's the last number in the list.
5. Ask which numbers to apply. "All" means the numbered ones only. Then end your turn and wait.
6. Write the chosen ones to the path in `planFile`: `{ "title": "Repeated rules removed", "edits": [ ... ] }`. For a word for word match, copy its `edit` as it is. For the others, write `{ "file": "...", "old": "exact text now in the file", "new": "..." }`.
7. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" apply --plan <file>`. It prints the diff and a code, and changes nothing. Read `rules` in the output too: a script checked that every rule with a strong word, such as must or never, is still there, and lists other sentences that go under `alsoGone`. For each one under either, point to the copy that says the same thing, or fix the edit. If the diff is what the user agreed to, run it again with `--code <code>`. Say that `/tokens-on-trial:undo` puts it back.

## Which copy to keep

- A shared project file reaches teammates, and a personal file reaches the user's other projects. Neither can stand in for the other. If the user asks to remove one anyway, say who loses the rule, and get a yes to that.
- Keep the more specific copy when one is general.
- If one copy is in a skill, it loads only when that skill is used. Keep the CLAUDE.md copy if the rule applies to all work, and the skill's copy if it applies only to that job.
- A repeat can be on purpose, such as a safety rule. Ask before removing one.

At the end, say once that `/tokens-on-trial:stats-page` lists word for word repeats too, under Tools.
