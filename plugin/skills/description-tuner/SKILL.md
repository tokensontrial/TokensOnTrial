---
name: description-tuner
description: Use when a skill's description is long, vague, or makes the skill run at the wrong times or not at all.
argument-hint: "[skill name]"
disable-model-invocation: true
---

# Description tuner

Make a skill's description short, and clear about when to use the skill.

## Steps

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" skills`. It lists the user's own skills, longest description first, with each file. `loadedByAgents` names helper agents that are given the whole skill by name, so don't make such a skill run only when typed without saying that those agents would lose it. Work on the skill in `$ARGUMENTS`. With none named, work on the first three, plus any other on the list that publishes, deploys, sends, pays or deletes.
2. Read each of those skill files whole, and settle two things for each before writing anything:
   - **Who starts it?** If it publishes, deploys, sends, pays or deletes, or its text says to wait for the user, it should only run when typed. Go to "If the skill should only run when typed", and skip steps 3 to 6 for it.
   - **What would be lost?** List each fact, rule or number in the description that the body doesn't hold. Each one moves into the body as part of the same change.
3. For each skill left, write four requests that should start it and four similar ones that shouldn't. Write them before the new description.
4. Draft a description of one or two sentences: when to use the skill, then the words a person would really say. Leave out how the skill works.
5. Test the old and the new description with two fresh helper agents, one each. Start both in one message and in the foreground, never in the background, so their answers come back in this same turn. They can cover all the skills in one go. Give each helper only this: a list of skill names and descriptions (these skills plus others from step 1, five in all at most), the requests in mixed order, and "Using only this list, name the one skill each request should start, or none."
6. Count the right answers. Don't end the turn before this: "waiting for the helpers" is not an answer the user can act on. If helpers can't be started here, or an answer doesn't come back, say the new description is untested, and leave the choice to the user. Suggest the new description only if it gets at least as many right as the old one.
7. Show every skill you worked on, in the shape below. Ask, then end your turn and wait.
8. After a yes, write a plan to the path in `planFile` from step 1, with the description and any moved fact in the same plan:

```json
{ "title": "Shorter description for deploy",
  "edits": [ { "file": ".claude/skills/deploy/SKILL.md", "old": "the description lines now in the file", "new": "description: ..." },
             { "file": ".claude/skills/deploy/SKILL.md", "old": "a line now in the body", "new": "that line, then the moved fact" } ] }
```

Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" apply --plan <file>`, check its diff and anything it lists under `rules.missing` or `rules.alsoGone`, then run it again with `--code <code>`. `/tokens-on-trial:undo` puts it back.

## What to show for each skill

- The old and the new description, or the one line that makes it run only when typed.
- Moved into the body: each fact, and where it goes. Write "nothing" if there's none.
- Both scores, and the estimated tokens saved.

If a skill is fine as it is, name it and say so in one line.

## If the skill should only run when typed

Suggest adding `disable-model-invocation: true` under its description instead of a shorter one. The description then costs nothing at startup, and typing the skill's name still runs it. Say plainly that Claude will no longer pick it alone. It needs no test.

## Limits

- Skills from an installed plugin can't be edited here. Name the plugin and move on.
- Eight requests a skill is a small test. Call the result a sign, not proof.
- `tokensSaved` counts only the description, which is what loads at startup. `tokensSavedWhenRead` is the rest of the file, and moving text into the body makes it negative.
