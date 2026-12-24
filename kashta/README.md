# Kashta Pro Max

A one-link invite page for the kashta. No sign-in: everyone taps their own face, ticks the
slots they can make, ranks the food, votes on who cooks, sorts out a ride and signs the pledge. Answers show up live for everybody.

Live at https://mbineissa-glitch.github.io/watchlog/kashta/

## What's where

| File | What it holds |
| --- | --- |
| `content.js` | Members, dates, food options, rules and all wording in English, Arabic and Kuwaiti. Edit this to change the page. |
| `app.js` | Draws the page, works out the plan and the packing list, talks to the database. |
| `styles.css` | The look. |
| `img/` | Team photos (`name.jpg` for the card, `name-face.jpg` for the small avatar) and last-kashta photos. |
| `supabase-kashta.sql` | The database tables and rules, for reference. Already applied. |

## How the plan is worked out

The busiest slot wins. It then stretches over neighbouring slots that at least 60% of that
crowd can also make, up to four slots. If the window includes an overnight slot it's an
overnight trip, and the meal count, packing list and cost split all follow from that.
The organizer can lock a time and a food choice, which overrides the votes.

## Jobs, food and cars

- Two jobs are fixed in `content.js` (`roles`). The cook and the jam'iya run go to whoever gets the most
  nominations; the organizer can assign them instead.
- Food is a ranked vote: first choice 3 points, second 2, third 1.
- A driver offers seats and passengers take them. The database refuses a seat that isn't there, so two
  people tapping at the same moment can't overbook a car.
- The checklist (`gear` and `buy` in `content.js`) is shared: a tick shows for everyone, with who ticked it.

## Adding a member

1. Add `img/<id>.jpg` (4:5 portrait) and `img/<id>-face.jpg` (square).
2. Add an entry to `members` in `content.js`. The `id` is lowercase letters, digits or dashes.

## Data and access

Answers live in four tables in the watchlog Supabase project (`kashta_responses`,
`kashta_state`, `kashta_checks`, and `kashta_layouts` for the camp layouts people save in the setup section). The public key can read and write answers and nothing else: it cannot
delete, cannot change the plan, and cannot see watchlog data. Organizer actions go through
PIN-checked database functions, with a lockout after eight wrong tries.

Add `?demo` to the address to try the page with made-up answers that are never saved.

## Publishing an update

Bump the number in three places so open phones pick the new build up by themselves: `BUILD` in
`app.js`, `version.json`, and the `?v=` on every file in `index.html`.

## The setup planner

`layout.js` holds the things you can place, the original plan and Claude's own layout; `layout-app.js` is the
drag-and-drop board. Each person keeps one saved layout. Things only move after tapping "Rearrange", so
scrolling past the board never drags anything.
