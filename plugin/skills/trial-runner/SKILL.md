---
name: trial-runner
description: Use when a CLAUDE.md, skill or connector was just trimmed and the user wants to know whether Claude still works as well.
argument-hint: "[change id]"
disable-model-invocation: true
---

# Trial runner

Compare Claude's work before and after a trim, on the same small tasks. A script makes the copies, runs the sessions and hides which version is which.

## Steps

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" history`. Use the change in `$ARGUMENTS`, or the latest one with `thisProject` true and `undone` null. Skip entries marked `tickets`: sorting tickets isn't a trim, so there is nothing to compare.
2. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" history <id>`. For each file, `removed` holds the text the trim took out and `added` holds what took its place. Never guess the trim from its title. List each detail that is in `removed` and not in `added`, starting with anything under `rules.missing`, `rules.changed` or `rules.alsoGone`. Those details are what this trial is about, not the new wording. If there are none, say the trim lost nothing you can test, and ask whether to go on.
   Then write up to three small tasks where the right result depends on one of those details. At least one must be real work of the kind done in this project, such as a small code change. Don't mention the rule in the task, or the task gives the answer away.
3. Write the pass or fail checks for each task now, before any run. At least one check has to fail when a lost detail is ignored. Give it `watches`, with the words copied from `removed`. Prefer a command that a script can run, such as `npm test` or a short `node -e`, because tools like `grep` may be missing on Windows.
4. Write them to the path in `planFile`, which step 2 printed. Don't look for another folder. If writing there is refused, say so and end your turn:

   ```json
   { "runs": 3, "model": "sonnet", "allow": ["Bash(npm test)"],
     "tasks": [ { "id": "fix-total", "prompt": "The total is wrong when ...",
       "commit": "a1b2c3d", "bring": ["test/total.test.js"],
       "checks": [ { "name": "total is right", "run": "node --test test/total.test.js" },
                   { "name": "old tests pass", "run": "npm test", "stays": true },
                   { "name": "reply is under 100 words", "look": "count the words in reply.md" } ] },
                { "id": "add-helper", "prompt": "Add a small helper that ...",
       "done": { "src/shared/pad.js": "whole text" },
       "slip": { "src/pad.js": "whole text" },
       "checks": [ { "name": "helper is in the shared folder", "watches": "New helpers go in src/shared",
                     "run": "node -e \"process.exit(require('fs').existsSync('src/shared/pad.js') ? 0 : 1)\"" } ] } ] }
   ```

   `runs` is per task on each version. `allow` lists the only commands the sessions may run. Leave `model` out to use the user's default. A check has `run`, a command where exit code 0 is a pass, or `look`, for you to judge.

   Give each task a finished version, so its checks can be proved fair. `commit` is work the project already did: the task starts just before that commit, and `bring` names files from it, such as its tests, that are added only when the checks run. `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" trial commits` lists good ones. For a new task, use `"done": { "path": "whole text of the file" }` with a working answer instead. `slip` is the same work done by someone who never saw the lost detail: it works, but breaks that rule. The sessions never see any of these.
5. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" trial start --change <id> --tasks <file>`. Nothing runs yet. If there's a `warning`, fix that before showing anything. Then show the user the tasks, the number of sessions and the guessed cost, and these two lists word for word, in a code block:
   - `commandsThisRuns`: the check commands, which run on copies of the project but with the user's own access to the computer.
   - `commandsSessionsMayRun`: what the test sessions may run by themselves. Say so if it's empty. They may also edit files in their own copies.

   Ask, then end your turn and wait.
6. After a yes, run it again with `--code <code>`, in the background, because it can take many minutes. It first proves the checks, which uses no tokens: each one has to fail on the starting code and pass on the finished code. A check marked `stays` has to pass on both, so use `stays` only for something that already passes before the work, such as the old tests. A check on code the task adds never gets it. A check with `watches` also has to fail on the `slip`. If one isn't fair, it says which and stops before any session. Fix it, then go back to step 5 and ask again, because the commands changed. Otherwise it runs three sessions at a time, and `proof` says what each check showed. If it was interrupted, the same command carries on.
7. Score each check in `toScore` from that run's `results/<run>/reply.md` and `changes.diff`. Don't open `key.json`, the copies or CLAUDE.md while scoring: they show which version it was. Save the scores as `{ "run-01": { "check name": true } }`. If a run never tried the task, say so and don't draw a result from it.
8. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" trial reveal <folder> --scores <file>`, or without `--scores` if `toScore` was empty. It shows the versions, compares them and deletes the copies.

## Answer with

1. One sentence: the `verdict`.
2. A table: task, full passes with the old text, full passes with the new text.
3. What each version cost, from `costPerVersion`. Call it the price of the trial, never proof of a saving, because runs vary too much. If `refused` shows different `times` for the two versions, say so from `costNote`, and don't compare the costs. `refused.what` lists what was refused. The user can add a command to `allow` for a later trial, but that's their choice, so don't add it yourself.
4. What the test didn't cover, and how many runs it rests on.
5. If the new version did worse: the check that failed, and an offer to run `/tokens-on-trial:undo`.

## Read the result honestly

- "No difference found" is not proof that nothing changed.
- If every run passes everything, say the tasks may have been too easy.
- One extra failure can be chance. Offer more runs before blaming the trim.

## If it stops

- **Not logged in:** ask the user to run `claude auth login` in a terminal once, then run the same command again.
- **Outside the project:** a trim to a personal file or skill can't be compared this way, because both copies load the same one. Say so. Don't fake it with helper agents: they load the current text too.
- **Edited after the trim:** the two versions would differ in more than the trim. Say so and stop.
- The copies leave out installed packages such as `node_modules`, and files git ignores. Choose checks that work without them, or put the install command in the check.
