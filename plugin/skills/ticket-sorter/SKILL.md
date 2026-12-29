---
name: ticket-sorter
description: Use when a project's tickets sit in one long file, or Claude reads finished and backlog tickets while working on current ones.
argument-hint: "[ticket file]"
disable-model-invocation: true
---

# Ticket sorter

Keep current tickets in one short file, with backlog and finished tickets in files that are read only when needed.

## The files

| File | Holds | When Claude reads it |
|---|---|---|
| `tickets/current.md` | Tickets being worked on now | When working on tickets |
| `tickets/index.md` | One line per ticket: number, title, which file | Search it to find a ticket that isn't current |
| `tickets/backlog.md` | Tickets not started | Only the one ticket asked for |
| `tickets/finished.md` | Finished tickets | Only the one ticket asked for |

Rules that apply to every ticket stay at the top of `current.md`, once.

If `tickets/index.md` already exists, go to "After that".

## First time: split the file

1. Find the ticket file in `$ARGUMENTS`, or the longest ticket file in the project. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" tickets scan <file>`. Report its size in tokens (estimated) and how many tickets it holds. Don't read the whole file.
2. The scan guesses a state for each ticket from its status line and ticked boxes. If nearly every ticket has the same guess, the marks aren't kept up to date: say so, and ask what to sort by, such as the issue tracker or a list from the user.
3. List the tickets whose state isn't clear, to ask about together with the plan in step 6. Until answered, they go in the backlog, marked "state unclear" in the index.
4. Search the project for scripts and instructions that name the old file. List each one with the change it needs. A script that reads the old file will break, so either fix it in the same plan, or leave the original in place with `"keepOriginal": true`.
5. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" newfile`, and write a plan to the path it prints:

   ```json
   { "file": "TICKETS.md", "folder": "tickets",
     "states": { "APP-12": "current", "APP-3": "finished" },
     "rest": "backlog", "unclear": ["APP-7"], "keepOriginal": false,
     "edits": [ { "file": "CLAUDE.md", "old": "exact line now in the file", "new": "that line, then the new line" } ] }
   ```

   `rest` places every ticket not named in `states`. Use `edits` for the changes from step 4 and to add this line to CLAUDE.md: "Tickets: read `tickets/current.md`. For any other ticket, search `tickets/index.md` for it, then read only that ticket."
6. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" tickets split --plan <file>`. Nothing changes yet. Show how many tickets go in each file, the size of `current.md`, and the changes to other files. Ask, then end your turn and wait.
7. After a yes, put any answers in the plan, run it once more for a new code, then run it again with `--code <code>`. The script copies each ticket word for word, checks that every one is in exactly one file, and saves the original. If it reports a problem, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" undo <id>` and say what went wrong.

Never move or retype tickets by hand. `/tokens-on-trial:undo` puts the old file back. Say once that tickets can also be moved on the page that `/tokens-on-trial:stats-page` opens, under Tools.

## After that

- **Started:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" tickets move APP-12 current`
- **Finished:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" tickets move APP-12 finished`
- **New idea:** add it to `backlog.md` under its own `## APP-40 Title` heading, or to `current.md` if the user says it's for now. Then run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" tickets index`.
- **Asked about an old ticket:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" tickets show APP-12` prints only that one.
- **Something looks off:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" tickets check` compares the index with the files.

Add `--folder <folder>` if the files aren't in `tickets/`.

If tickets live in an online tracker or a sheet, don't copy them into files. Read them with a filter for the current ones instead.
