---
name: trim-suggester
description: Use when a CLAUDE.md or SKILL.md file is long or wordy and should cost fewer tokens without changing what it tells Claude to do.
argument-hint: "[file]"
disable-model-invocation: true
---

# Trim suggester

Shorten one instruction file while keeping every instruction in it.

## Steps

1. Read the file in `$ARGUMENTS`. With no file named, use the project's CLAUDE.md.
2. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" names <file>`. It changes nothing, and gives you two lists to work from:
   - `passages`: every paragraph, list, table and piece of code, with its lines, heading and size. `long` marks the ones with the most to gain. `examples` is how many examples a passage seems to hold.
   - `missing`: files the text names that aren't there. Search the project for each one, in case it moved. `maybeMadeLater` holds names whose folder isn't there either. Those are normal, so say nothing about them, unless the text tells Claude to read one.
3. List every rule, name, number, path, command and exception in the file. This is the keep list. An example goes on it only when it holds an exception, a format or a number that its rule doesn't give.
4. Go through `passages` in order, and give every one a verdict: trim, question or keep. Do this before looking at anything else, and don't skip one because it holds a rule. A rule can stay whole and still lose half its words. Look for:
   - a plain rule wrapped in many words, such as "it would be a good idea to try and make sure that..."
   - background stories around a rule. Trim the story and keep the rule.
   - several examples of one rule. See "Repeated examples" below. Every passage with `examples` needs a trim, or a reason to keep them. One good reason: each line is a rule of its own, such as a table of old functions and what to use instead of each.
   - a table with two columns that works as a short list. A table with more columns stays a table.
   - facts Claude can see in the code
5. For each fact about the code, open the code and find it. Copy the line of code that shows it. If you can't find it there, or the text gives a reason the code doesn't, it stays on the keep list.
6. Draft shorter wording for each passage. Check the draft against the keep list, item by item.
7. Write all the drafts to the path in `planFile`, in the shape under "Applying". Write the file directly, not through a script. Then run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" draft --plan <file>`. It changes nothing, and counts the old examples each draft still quotes. See "The count" below. Don't show a trim before this.
8. Show the result in the shape below. Ask which trims to apply, then end your turn and wait.
9. Apply only the chosen trims, as below.
10. Report what changed, the estimated saving at each start (`tokensSaved`) and each time the file is read (`tokensSavedWhenRead`), and that `/tokens-on-trial:undo` puts it back. If a rule was reworded, suggest `/tokens-on-trial:trial-runner`. Give the saving in tokens, never in money: no test has shown that a trim makes a short session cheaper. Add that `/tokens-on-trial:stats-page` lists every trim, with undo.

## Repeated examples

When several examples show one rule, keep the clearest one, or two if one isn't enough, and drop the rest. An example is the whole pair: what to write and what not to write. Dropping one drops both halves. Decide with these questions, in order:

1. Does an example hold an exception, a format or a number the rule doesn't give? Keep that example.
2. Do the others each show a different mistake? They still repeat the rule. Keep one, and describe the kinds of mistake in a few plain words. Describe, don't quote: a list of the old wrong versions is still the old examples.
3. Would someone who has only the rule, those few words and the kept example still get the dropped cases right? Then the trim is sound. If not, add the missing words.

### The count

`draft` gives one entry in `sets` for each group of examples a draft touches: `examples` is how many there were, `stillQuoted` how many the draft still shows, and `quotes` which ones. An example counts if either half is still quoted. Go by these numbers, not your own count.

Where `cutMore` is true, more than half are left. Cut that draft again, write the plan again and run `draft` again, until no set has it. Stop sooner only for an example that question 1 protects or that is a rule of its own, and say which one and why when you show the trim. "They are the names in use" isn't a reason when the code shows those names. Taking out only words like "For example" isn't a trim.

If a trim cuts examples and has no entry in `sets`, the script didn't recognise them. Count those by hand, the same way.

Old:

> Chart titles state the finding. For example, "Sales fell in May", not "Sales by month". For example, "Most readers stop at page two", not "Reader data". For example, "Rent takes half the budget", not "What does the budget look like?"

New:

> Chart titles state the finding, not the axes, the data or a question: "Sales fell in May", not "Sales by month".

One of the three examples is left. The other two are gone, both halves, and "the data or a question" covers what they warned about.

## What to show

1. **Trims**, up to eight, largest first, with no count in front of the list. For each: the full old text and the full new text, as below, the estimated tokens saved, anything on the keep list that would go, and, for a fact cut because the code shows it, the file and that line of code. In a SKILL.md, only the description loads at startup. Say that a trim to its body saves tokens only when the skill is used.
2. **Questions**, one for each rule that names something in `missing`, conflicts with another rule or looks out of date. Quote the rule with its line, and ask what's right. These aren't trims, so leave them as they are until the user answers.
3. **Kept as they are**, in one line: the heading of every passage marked `long` that isn't above, each with a reason of a few words. Check here that every `long` passage has a place in one of the three.

Show the old text of every trim word for word, copied from `old` in the plan, in a code block under "Old". Put `new` in one under "New". Do this for tables, lists and long passages too, however many lines they take. Never describe the old text, shorten it with "..." or give only its line numbers: the user can't agree to cut words they can't see. If a passage is only being removed, write "New: nothing, this goes". Before you send the answer, check that every trim has its old text in full.

With nothing to put under a heading, leave it out. If there are no trims and no questions, say the file is fine as it is.

## Applying

Write only the chosen trims to the path in `planFile`, which step 2 printed, over the drafts that are in it:

```json
{ "title": "Shorter testing rules",
  "edits": [ { "file": "CLAUDE.md", "old": "exact text now in the file", "new": "shorter text" } ] }
```

Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" apply --plan <file>`. It changes nothing: it prints the exact diff and a code. Check that the diff is what the user agreed to, and read `rules` in the output. A script compared every rule with a strong word, such as must, never, always, don't or "only ... may", before and after:

- `missing`: the rule is gone. Fix the wording so it stays, or name the rule and get a yes to losing it.
- `changed`: compare `was` with `now`. If the new wording is weaker or drops a detail, fix it. `weaker` true means the old wording forbids something and the new one doesn't.
- `alsoGone`: other sentences with nothing like them in the new text. The script can't tell a story from an instruction, so read each one. If it tells Claude to do something, treat it like `missing`. A repeated example the user agreed to drop may show up here or there, and is fine if the rule still covers it.
- `kept`: how many are still there word for word.

`examplesLeft` in the output lists any trim that still quotes more than half of its old examples. Cut it again and show the new wording, unless the user has already agreed to it as it is.

The script can miss a rule, above all a detail that drops out of a sentence that stays, so the keep list still counts. Never tell the user that it proves nothing was lost. Then run it again with `--code <code>`. It saves the original first. If a wording was changed after the user's yes, show the diff and ask again.

Don't edit the file any other way, because `undo` only knows about changes made here.

## When unsure

- If a trim saves under about 30 tokens, leave it out unless it also makes the rule clearer. Judge that on the finished shorter draft of the whole passage, not on dropping one line or one example.
- If a line repeats word for word, leave it and mention `/tokens-on-trial:duplicate-finder`.
- If the file belongs to an installed plugin, say it can only be changed through that plugin.
