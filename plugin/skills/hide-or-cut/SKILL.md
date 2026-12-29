---
name: hide-or-cut
description: Use when the user wants to hide skills they never use, or remove a whole section from a CLAUDE.md or rules file, so less loads at the start of each session.
argument-hint: "[skill or section]"
disable-model-invocation: true
---

# Hide or cut

Hide skills that were never used, and cut whole sections the user no longer needs. Only the user knows what is still needed, so they pick.

## Steps

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" cuts`. It changes nothing. `skills` holds the user's own skills with no recorded use, and `sections` holds the sections of the CLAUDE.md and rules files that load at startup.
2. If `$ARGUMENTS` names one or more of them, take those and go to step 4.
3. Otherwise show two short numbered lists, up to five each, largest first: name, tokens, and for a section its file. Offer the rest. Ask which ones to hide or cut, then end your turn and wait.
4. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" cuts --pick <id>,<id>` with the `id` of each pick. Nothing changes yet. Show the diff it prints.
5. Read `rules` in the output. Each one under `missing` is a rule with a strong word, such as must, never or "only ... may", that goes with the section. Name every one, because the user may want to keep it. `alsoGone` lists the other sentences that go. Point out each one that tells Claude to do something, because the script can't tell it from a plain fact.
6. Ask for a yes to exactly this, then end your turn and wait.
7. After the yes, run the same command with `--code <code>`. Say what changed, `tokensSaved` as an estimate for each new session, and that `/tokens-on-trial:undo` puts it back.

## Say this where it applies

- Always, once, beside the skills: what `covers` says about the counts.
- `enoughSessions` false: fewer than five sessions could have used the skill, so "never used" doesn't mean much yet. `inSessions` counts only sessions that had the skill, so a new skill starts at 0.
- `everyProject` true: the change reaches all of the user's projects.
- A hidden skill isn't deleted. Claude no longer picks it alone, but typing `/name` still runs it.
- If the answer has a `note`, the skill list is over Claude Code's limit, and `tokens` is 0 for each skill. Say that hiding one makes room for the others and may save nothing. Don't quote `descriptionTokens` as a saving.

## If something isn't in the list

- A skill that a helper agent loads by name, in the `skills:` line of its file, isn't listed. Hiding it could stop that agent from getting it.
- A skill that was used isn't listed. Shorten its description with `/tokens-on-trial:description-tuner` instead.
- Skills from a plugin are switched off with the whole plugin, in `/plugin`.
- To keep part of a section, use `/tokens-on-trial:trim-suggester`.
- If the user wants to tick them on a page, `/tokens-on-trial:stats-page` has the same list under Trim.

Don't edit the files any other way, because `undo` only knows about changes made here.
