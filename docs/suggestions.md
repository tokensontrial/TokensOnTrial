# Every suggestion Tokens On Trial can make

For checking before a release: go through each row on a project where it should show, and one where it shouldn't. `test/suggestions.test.js` fails when a kind of trim, a habit, a limit or an audit's next step is missing here. The last section is kept by hand.

Nothing here changes a file by itself. Each change is shown first and can be undone.

## Trims (the Trim tab)

The kind is the word the code uses. "Suggested" ones are listed at the top. The others are under "Cut something yourself", where the person decides.

| Kind | What it suggests | When it shows | When it doesn't | Check that |
|---|---|---|---|---|
| `repeat` | Cut a passage that loads twice, word for word | The same words are in two places that load together, under the same heading and lead-in line | The lead-in lines differ, such as "Never:" and "Ask first:". Under different headings it's listed, but not suggested | The first copy stays, and a personal rule isn't cut because one project has it too |
| `skill` | Hide a skill from Claude | It was in the list for at least 5 sessions and never used | A helper agent asks for it by name. Under 5 sessions it's listed, but not suggested | Typing `/name` still runs it. With the skill list over its limit, no saving is promised |
| `connector` | Switch a connector off for this project | It loaded in enough sessions, is in the newest one, and was never used | It's already off, or it looks like part of the Claude app | One that can't be switched off here is listed under "turn off yourself", with the right steps |
| `wording` | Replace a passage with a shorter one that Claude wrote | The person pressed "Ask Claude to look", or let Claude look by itself, and it saves at least 10 tokens | The passage is no longer in the file word for word | No rule, name, number or exception is lost, and the rule check above the edit says so |
| `section` | Cut a whole section of an instruction file | Listed when a file has at least two headings at the same level. Never suggested | The file can't be changed from here | Only that section goes |

## Habits (the Trim tab, and `better-habits`)

A habit shows when it happened at least 3 times in 30 days and made up at least 1% of the cost, unless the table says otherwise.

| Id | What it finds | What it suggests | Adds a rule |
|---|---|---|---|
| `small-chats` | Whole chats on a big model that only looked things up or made a small edit | `/model sonnet` before the first message | Yes |
| `small-helpers` | Helper agents on a big model that did the same | Sonnet for helpers that only search | Yes |
| `long-output` | Commands that printed over 4,000 tokens | Ask for only the lines that matter | Yes |
| `repeat-reads` | A file read again while the same text was still in the conversation | Use what was already read | Yes |
| `screenshots` | Many pictures: at least 10, and 5% of the cost | A screenshot only when the look matters | Yes |
| `breaks` | Coming back after a break, so the whole chat is paid for again | `/clear` when a task is done | Yes |
| `switching` | Changing model or fast mode in the middle of a chat | Pick the model first | No, only the person can change it |

## Limits ("Try other settings", and `try-settings`)

The first two show what the last 30 days would have cost. The number of helpers shows no figure, because the logs can't tell. A size that would be too small for the project's own startup is left out.

| Id | What it changes | Sizes it offers |
|---|---|---|
| `idle` | When a chat left alone is shortened | 100,000 and 150,000 |
| `long` | When a long conversation is shortened | 100,000, 150,000, 200,000 and 300,000 |
| `helpers` | How many helper agents run at once | 3, 5 and 10 |

## Next step of an audit (`bloat-audit`)

The audit names one command for the largest thing that has a command, or none when nothing is over 200 tokens. A connector that is part of the Claude app can be named too, and that command then says it can't be switched off:

- `/tokens-on-trial:trim-suggester` for an instruction file
- `/tokens-on-trial:hide-or-cut` for a skill of their own that was never used
- `/tokens-on-trial:description-tuner` for a skill of their own that was used
- `/tokens-on-trial:connector-check` for a connector
- `/plugin` for skills that come from a plugin

It names none for Claude Code's own skills and instructions, or for a file in a folder above the project.

## Said without being asked

- **Warning before a reload:** one line in Claude Code when an old conversation is reopened and has to be paid for again. It suggests `/clear`, or `/compact`.
- **Tickets (the Tools tab):** a long ticket file can be split, so Claude reads only the current ones.
- **Skill descriptions (the Tools tab):** the longest ones come first, with the command that shortens them.
- **Small jobs (Your tokens):** says what a smaller model would have cost. Restarts, failed helpers and repeat reads show only what was used.
