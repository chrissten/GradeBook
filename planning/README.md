# Planning kit

A place to **plan lesson plans away from the running app**: lay out the spring semester (or a
future year), turn another teacher's plan into the canonical format, and talk it over with an
assistant, without anything touching the site or its database.

Nothing here needs the app running, a database, or the network.

## What is here

| | |
| --- | --- |
| [`SPRING.md`](SPRING.md) | **Start here for the spring semester**: what to draft, the spring weeks and breaks, where each fall plan left off, what to decide first, and a message to paste to begin. |
| [`CLAUDE.md`](CLAUDE.md) | The brief for an assistant: who the school is, the calendar, the file format, how the school's plans read, how plans feed the gradebook, the open questions. Loaded automatically when a Claude Code session starts in this folder. |
| [`conventions.md`](conventions.md) | How the three fall plans (Algebra II, Geometry, Physics) are laid out, week by week, with the numbers. The thing to imitate, or to argue with. |
| [`calendar-2026-27.json`](calendar-2026-27.json) | The school year week by week: which days are on campus, at home or closed, and each week's number. |
| [`template.plan.json`](template.plan.json) | A blank plan file: the first spring week in the rhythm of the fall plans. |
| [`examples/`](examples) | The three fall plans exactly as the app exports them. |
| [`work/`](work) | Scratch space for drafts and other teachers' plans. **Ignored by git** until you decide otherwise. |
| [`../docs/plan-format/`](../docs/plan-format/README.md) | The format itself, and its JSON Schema. |

## Start a conversation

```powershell
cd C:\Users\chris\OneDrive\Code\GradeBook\planning
claude
```

Starting in this folder loads [`CLAUDE.md`](CLAUDE.md), and a small settings file here
(`.claude/settings.json`) stops that session from running `railway`, `curl`, `ssh` or the loaders
that write to a database. That is a seatbelt, not a guarantee; the brief also tells the assistant
to stay offline.

Good first messages:

- *"We are planning the spring semester for Geometry. Read the brief and the examples, then ask me
  what I want to settle first."*
- *"Here is Mrs. X's plan (paste it, or a path in `work/`). Turn it into a plan file and tell me
  what you had to guess."*
- *"Lay out Algebra II weeks 17 to 33 against the calendar, in the same rhythm as the fall."*

## The loop

1. **Talk it through.** The assistant drafts a plan file into `work/`.
2. **Check it** (offline, from `api/`):
   ```powershell
   cd ..\api
   npm run plan:check -- ..\planning\work\geometry.spring.plan.json
   ```
   It reports days that fall on a closure, problem lists worth a second look, counts that do not
   add up, and work that is never assigned or never checked.
3. **Edit** the file by hand or with the assistant. Repeat.
4. **When you are happy**, load it into the app on purpose: the plan page → **Import plan file**
   (it previews before it changes anything), or `npm run plan:load` for a database.

Going the other way, the plan page's **Download… → Plan file** gives you what the app has now, to
bring into a conversation or to hand-edit and import again.

## Keeping the data fresh

The example plans and the calendar are snapshots. Rebuild them when the app's data changes:

```powershell
cd api
npm run plan:calendar                                   # the calendar, from the code
# a plan from the app: plan page -> Download… -> Plan file   (or  npm run plan:export  against a database)
```
