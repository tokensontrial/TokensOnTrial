'use strict';
// The plain description at the bottom of each graph. The page on this computer
// and the copy on the person's own site both use it.
const ABOUT = {
  last: 'What this shows: everything this run sent to Claude and got back, split by what it was for. The whole bar is the run’s total. A wide yellow part means a lot loads before Claude starts. A wide gray part means a long conversation.',
  earlier: 'What this shows: earlier runs, newest first, each split in the same colors. Every bar is the same length, so compare the numbers on the right to see which run was bigger. Open one for its details.',
  share1: 'What this shows: how your cost splits between what loads at startup and the work itself. Startup content is sent again at every step, so trimming it takes tokens off every step too. No test has shown yet that this lowers the price of a short session. Screenshots and browser use get their own block when they add up.',
  running: 'What this shows: your tokens adding up, step by step, with the work of helper agents. A steep part is where they went fast. Dots mark where a session started, was sent again in full, or was shortened. Point at the line to read any step.',
  types: 'What this shows: what your cost went to. Longer bars cost more, and the colors are the sessions in the list above. Everything in a conversation is sent again at each step, so something added early costs more than the same thing added late.',
  context: 'What this shows: how long the conversation was each time it was sent. A rising line means every new step costs more. A drop means it was shortened, or a new session began.',
  stops1: 'What this shows: when a whole conversation was paid for again, and the likely reason. Claude’s saved copy lasts five minutes or an hour after its last use, depending on your plan. Finishing before a break, or starting fresh after one, avoids the cost.',
  back: 'What this shows: how many tokens go along when you send one more message in each conversation. That’s cheap while Claude’s saved copy lasts. After that the whole conversation counts as new, so a fresh chat can use less.',
  fails: 'What this shows: helper agents that stopped before they finished, and requests Claude Code sent again without telling you. You pay for a failed helper’s tokens even though its work is lost. Weighted tokens count each token by its price, so the number follows the cost and not only the size.',
  results: 'What this shows: the long results that cost the most. Each one is paid for once, then sent again at every later step until the conversation is shortened. Asking for less output, or starting fresh after a big one, lowers this.',
  looks: 'What this shows: what it cost when Claude looked at pictures or used a browser. It has its own color in the bar at the top. A picture is paid for once and then sent again at every later step, so a check early in a long conversation costs the most.',
  small: 'What this shows: times when a big model only looked things up or made a small edit. A smaller model costs less for those. Only clear cases are listed, and the price assumes the smaller model would have needed the same steps.',
  replay: 'What this shows: what the last 30 days here would have cost with other settings, worked out from your logs. Every saving is “at most”. Claude often has to read files again after a summary, and that isn’t counted. In a test of a similar tool, 74% was promised and 49% was saved.',
  habits: 'What this shows: ways of working that cost more than they needed to in the last 30 days, worked out from your logs. A rule is a line of text that Claude reads in every new session. Claude usually follows it, but it isn’t forced to, and it can’t change the model by itself.',
  files: 'What this shows: the tokens each file added to your conversations when Claude read it. Longer bars added more. A big file that’s read often is worth splitting. The Tools tab can split a ticket list.',
  daily: 'What this shows: each day’s tokens. Startup is what loads before Claude starts, and re-reading is the conversation sent again. The rest of the total is new material, Claude’s writing, and use that Claude Code counted but didn’t log.',
  savings: 'What this shows: each trim you made, and the tokens it has saved since. The saving is its size times the sessions started after it, so it grows as you work.',
  loads: 'What this shows: everything that loads before you type a word, biggest first. All of it is sent again at every step, so the long bars are the best places to trim.',
};
if (typeof module !== 'undefined') module.exports = { ABOUT };
