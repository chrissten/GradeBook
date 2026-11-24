#!/usr/bin/env python3
"""Reads one of the school's lesson plans (Word or Excel) and writes it as JSON for load-plan.ts.

    python extract_plan.py physics "Introductory Physics - Mr Stehno.docx" physics.json
    python extract_plan.py algebra "Math - Algebra 2 Lesson Plan - Mr Stehno.docx" algebra.json
    python extract_plan.py geometry "Math - Geometry Lesson Plans.xlsx" geometry.json

Three layouts, because the plans are laid out differently:

  physics   headings ("Week 7 - Oct 5 - Oct 9", "Monday, Oct 5 (At Home)") followed by
            "▹ Verb: thing" lines with sub-notes. Dates are in the document.
  algebra   five tables, each holding two weeks side by side, with weekday names only
            ("Monday:", "Tuesday:"). The cells in order are instructional weeks
            FIRST_WEEK, FIRST_WEEK+1, ... so the output carries week and weekday, and the
            loader finds the dates from the school calendar.
  geometry  a spreadsheet (needs openpyxl): one table per week with a real date above each
            day's cell. Independent work on Mon/Wed/Fri; instruction, tests and the
            "independent work check" on Tue/Thu. See the notes above extract_geometry.

This is a one-off bridge, not a product feature: it reads these three documents as they stand
and makes its best guess at each line. Anything it cannot place it keeps as plain text, and
the load-plan.ts dry run reports what did not line up, so the rest is fixed in the editor.
Needs python-docx (pip install python-docx).
"""
import argparse
import datetime
import json
import re
import sys

import docx

MONTHS = {m: i for i, m in enumerate(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], 1)}
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]
CAMPUS_WEEKDAYS = {"Tuesday", "Thursday"}

# ---------------------------------------------------------------------------------------
# Problem lists, the way the plans write them. (Mirrors parseProblems in lib/plans.ts, only
# far enough to know how many a line says it has.)
# ---------------------------------------------------------------------------------------

PAGE_REF = re.compile(r"\b(?:pp?|pg)s?\.?\s*\d+(?:\s*[-–]\s*\d+)?\.?,?", re.I)


def problem_numbers(text):
    if not text:
        return None
    rest = PAGE_REF.sub(" ", text).replace("–", "-").replace(" ", " ")
    rest = re.sub(r"[#()]", " ", rest)
    rest = re.sub(r"\b(?:exercises?|problems?|questions?)\b", " ", rest, flags=re.I).strip().rstrip(".,")
    if not re.search(r"\d", rest) or not re.fullmatch(r"[\d\s,\-]+", rest):
        return None
    numbers = []
    for part in rest.split(","):
        part = part.strip()
        if not part:
            continue
        m = re.fullmatch(r"(\d+)\s*-\s*(\d+)", part)
        if m:
            numbers += list(range(int(m.group(1)), int(m.group(2)) + 1))
        elif re.fullmatch(r"\d+", part):
            numbers.append(int(part))
        elif re.fullmatch(r"\d+(\s+\d+)+", part):
            numbers += [int(n) for n in part.split()]
        else:
            return None
    return numbers or None


def tidy(text):
    return re.sub(r"\s+", " ", text.replace(" ", " ")).strip(" ,.;:")


# ---------------------------------------------------------------------------------------
# Lines of work: "Energy Calculation Set 3, pg. 106, #1-5" -> title, scope, notes
# ---------------------------------------------------------------------------------------

NO_CHECK = "No checking at home: we will discuss it in class."


def split_work(rest):
    """-> (title, scope, notes, expected_count)"""
    notes, state = [], {"scope": None, "expected": None}

    def paren(m):
        inner = m.group(1).strip()
        if re.match(r"no checking at home", inner, re.I):
            notes.append(NO_CHECK)
        elif re.fullmatch(r"(?:work )?(first|second) half", inner, re.I):
            state["scope"] = re.sub(r"^work ", "", inner, flags=re.I).lower()
        elif re.fullmatch(r"\d+\s*(?:exercises?|questions?)", inner, re.I):
            state["expected"] = int(re.match(r"\d+", inner).group(0))
        elif re.fullmatch(r"[\d ,\-–]+", inner):
            state["scope"] = inner
        elif inner:
            notes.append(inner[0].upper() + inner[1:])
        return " "

    rest = re.sub(r"\(([^()]*)\)", paren, rest)
    m = re.search(r"#\s*([\d ,\-–]+)", rest)
    if m:
        state["scope"] = m.group(1).strip(" ,.")
        rest = rest[: m.start()] + " " + rest[m.end():]
    title = tidy(rest)
    return title, state["scope"], notes, state["expected"]


# ---------------------------------------------------------------------------------------
# Matching a check or a due line to the work it is about
# ---------------------------------------------------------------------------------------


class Works:
    """The work sets seen so far, by a key that survives the plans' small differences of
    wording ('Ch. 4 Energy Calculation Set 3' vs 'Energy Calculation Set 3, pg. 106')."""

    def __init__(self, keyfn):
        self.keyfn = keyfn
        self.titles = {}    # key -> first title seen
        self.assigned = {}  # title -> problem numbers assigned so far
        self.covered = {}   # title -> problem numbers already checked or handed in

    def add(self, title):
        key = self.keyfn(title)
        if key is None:
            return title
        return self.titles.setdefault(key, title)

    def find(self, title):
        key = self.keyfn(title)
        if key is None:
            return None
        if key in self.titles:
            return self.titles[key]
        if isinstance(key, tuple):  # physics: one title's words may sit inside the other's
            for k, t in reversed(list(self.titles.items())):
                if isinstance(k, tuple) and min(len(k), len(key)) >= 3 and (contains(k, key) or contains(key, k)):
                    return t
        return None


def contains(whole, part):
    return any(whole[i : i + len(part)] == part for i in range(len(whole) - len(part) + 1))


def physics_key(title):
    t = PAGE_REF.sub(" ", title.lower())
    t = re.sub(r"\bch(?:apter)?\.?\s*\d+\b", " ", t)
    t = re.sub(r"\bcomp\b\.?", "computations", t)  # "Basic Momentum Comp." is "Basic Momentum Computations"
    t = re.sub(r"\b(?:exercises?|the|and|of|finish|complete)\b", " ", t)
    words = tuple(re.findall(r"[a-z0-9]+", t))
    return words or None


def algebra_key(title):
    m = re.search(r"Lesson\s*(\d\.\d)", title)
    if m:
        return ("lesson", m.group(1))
    m = re.search(r"Chapter\s*(\d\.\d)\s*Exercises", title)  # 'Chapter 5.5 Exercises' is lesson 5.5
    if m:
        return ("lesson", m.group(1))
    if re.search(r"Mixed", title):
        m = re.search(r"Chapter\s*(\d)", title)
        return ("mixed", m.group(1)) if m else None
    if re.search(r"Cumulative", title):
        m = re.search(r"R\s*-\s*(\d)", title)
        return ("cumulative", m.group(1)) if m else None
    if re.search(r"Review", title):
        m = re.search(r"Chapter\s*(\d)", title)
        return ("chapter review", m.group(1)) if m else None
    if re.search(r"Summary Exercises", title):
        return ("summary exercises", "")
    if re.search(r"Final Preparation", title):
        return ("final prep", title.strip()[-1:])
    return None


def compress(numbers):
    """[1,2,3,4,5,9] -> '1-5, 9' (runs of three or more become ranges)."""
    numbers = sorted(set(numbers))
    parts, i = [], 0
    while i < len(numbers):
        j = i
        while j + 1 < len(numbers) and numbers[j + 1] == numbers[j] + 1:
            j += 1
        parts.append(f"{numbers[i]}-{numbers[j]}" if j - i >= 2 else ", ".join(str(n) for n in numbers[i : j + 1]))
        i = j + 1
    return ", ".join(parts)


def work_item(kind, title, scope, notes, expected, works, source_notes=()):
    """A WORK, CHECK or DUE line, tied to the work set it is about."""
    found = works.find(title)
    canonical = found or works.add(title)
    numbers = problem_numbers(scope)
    item = {"kind": kind, "work": canonical, "scope": scope, "notes": list(notes) + list(source_notes)}
    if kind == "WORK":
        works.assigned.setdefault(canonical, set()).update(numbers or [])
        return item

    item["_expected"] = expected if expected is not None else (len(numbers) if numbers else None)
    item["_matched"] = bool(found)
    if found:
        # Which problems does this line cover? What it says, or else the part of what has been
        # assigned so far that nothing has covered yet, or else all of what has been assigned.
        so_far = works.assigned.get(canonical, set())
        covered = works.covered.setdefault(canonical, set())
        chosen = set(numbers) if numbers else None
        if chosen is None and expected:
            fresh = so_far - covered
            chosen = fresh if len(fresh) == expected else (set(so_far) if len(so_far) == expected else None)
        if chosen:
            covered |= chosen
            item["_chosen"] = sorted(chosen)
    return item


def finalize(days, works):
    """Once every part of every work is known: a check that covers all of its work's problems
    leaves its scope empty (the plan adds it up); one that covers only a part says which."""
    for day in days:
        for item in day["items"]:
            chosen = item.pop("_chosen", None)
            if chosen is not None and item["kind"] in ("CHECK", "DUE"):
                total = works.assigned.get(item["work"], set())
                item["scope"] = None if set(chosen) == total else compress(chosen)
    return days


# ---------------------------------------------------------------------------------------
# Physics: headings with dates, "▹ Verb: thing" lines, sub-notes
# ---------------------------------------------------------------------------------------

VERBS = {
    "prepare for upcoming lab": "PREPARE",
    "print, read, and bring to class": "PREPARE",
    "print and preview": "PREPARE",
    "print and complete": "WORK",
    "complete and correct": "WORK",
    "independent work check": "CHECK",
    "read & study": "READ",
    "hand in": "DUE",
    "in class": "CLASS",
    "reread": "READ",
    "review": "REVIEW",
    "study": "REVIEW",
    "read": "READ",
    "write": "WRITE",
    "prepare": "PREPARE",
    "complete": "WORK",
    "due": "DUE",
    "preview": "READ",
}
VERB_RE = re.compile(
    r"^(?P<verb>" + "|".join(sorted((re.escape(v) for v in VERBS), key=len, reverse=True)) + r")(?=\s|:|$)\s*:?\s*(?P<rest>.*)$",
    re.I,
)
NOTE_START = re.compile(
    r"^(Check your answers|Take notes|Work each|Be sure|Apply |Refer to|Share document|Bring questions|"
    r"Assign small|Set up the examples|\(do not read|Graph\(s\))",
    re.I,
)
STUDY_NOTE = "Take notes for class discussion and make flashcards."


def content_kind(text):
    t = text.lower()
    if re.search(r"\b(preparation|prep)\b", t):
        return "ACTIVITY"  # "Fall Semester Final Preparation Guide" is class work, not the final
    if re.search(r"\b(test|final|finals|exam)\b", t):
        return "TEST"
    if re.search(r"\b(lab|pre-lab|discussion|memory work|class review)\b", t):
        return "ACTIVITY"
    return "TOPIC"


PREFIX = {
    "print and preview": "Print and preview",
    "print, read, and bring to class": "Print, read, and bring to class",
    "prepare for upcoming lab": "For the upcoming lab",
    "reread": "Reread",
}


def physics_year(month):
    return 2026 if month >= 8 else 2027


def extract_physics(path):
    paragraphs = [(p.style.name, p.text.replace("\u00a0", " ").strip()) for p in docx.Document(path).paragraphs]
    works = Works(physics_key)
    days, day, last = [], None, None
    day_re = re.compile(r"^(Monday|Tuesday|Wednesday|Thursday|Friday),\s+(\w{3})\s+(\d+)")

    def note(text):
        targets = last["children"] if last and last["children"] else ([last["item"]] if last and last["item"] else day["items"][-1:])
        for item in targets:
            item["notes"].append(text)

    for style, text in paragraphs:
        if not text or text == "Table of Contents":
            continue
        m = day_re.match(text)
        if m:
            if day is not None:
                days.append(day)
            date = datetime.date(physics_year(MONTHS[m.group(2)]), MONTHS[m.group(2)], int(m.group(3)))
            day = {"date": date.isoformat(), "weekday": m.group(1), "noClass": None, "items": []}
            last = None
            continue
        if day is None or text.startswith("Week "):
            continue
        if text.startswith("ENJOY YOUR"):
            days.append(day)
            day, last = None, None
            continue

        body = text.lstrip("\u25b9 ").strip()
        bullet = text.startswith("\u25b9")
        campus = day["weekday"] in CAMPUS_WEEKDAYS

        # Days the calendar already knows about, or that the class skips.
        if re.search(r"closed for", body, re.I):
            day["skip"] = "closed"
            continue
        if re.match(r"No class today", body, re.I):
            day["noClass"] = "Final exams" if re.search(r"final exam", body, re.I) else "No class"
            continue

        verb = VERB_RE.match(body)
        if not (bullet or verb):
            # A sub-line: a note, or (in a List Paragraph) a child of the line above it.
            if NOTE_START.match(body) or style != "List Paragraph" or last is None:
                note(body)
                continue
            child = make_physics_item(last["kind"], last["prefix"] + body if last["prefix"] else body, campus, works)
            if last["study"]:
                child["notes"].append(STUDY_NOTE)
            if last["item"] is not None and last["kind"] == "WORK" and not last["children"]:
                day["items"].remove(last["item"])  # "Complete: Ch. 4 Energy" was only a heading
                last["item"] = None
            last["children"].append(child)
            day["items"].append(child)
            continue

        if verb:
            name = verb.group("verb").lower()
            rest = verb.group("rest").strip()
            kind = VERBS[name]
            if kind == "CLASS":
                kind = content_kind(rest)
            if kind == "WORK" and campus:
                kind = "ACTIVITY"  # "Complete Lab 3, Experiment 3, ..." in class is the lab itself
            prefix = PREFIX.get(name, "")
            prefix = prefix + ": " if prefix else ""
            last = {"kind": kind, "item": None, "children": [], "study": name == "read & study", "prefix": prefix}
            if not rest:
                continue  # its sub-lines are the items
            item = make_physics_item(kind, prefix + rest if kind not in ("WORK", "CHECK", "DUE") else rest, campus, works)
            if last["study"]:
                item["notes"].append(STUDY_NOTE)
            last["item"] = item
            day["items"].append(item)
            continue

        due = re.match(r"^(?P<title>.*\S)\s+Due\b\s*(?P<rest>.*)$", body)
        if due and campus:
            item = make_physics_item("DUE", due.group("title") + " " + due.group("rest"), campus, works)
        else:
            item = make_physics_item(content_kind(body) if campus else "NOTE", body, campus, works)
        last = {"kind": item["kind"], "item": item, "children": [], "study": False, "prefix": ""}
        day["items"].append(item)
    if day is not None:
        days.append(day)

    out = []
    for d in days:
        if d.get("skip") == "closed":
            continue  # the calendar already shows the closure
        out.append({"date": d["date"], "noClass": d["noClass"], "items": [dedupe_notes(i) for i in d["items"]]})
    return finalize(out, works)


def dedupe_notes(item):
    seen, kept = set(), []
    for n in item["notes"]:
        key = re.sub(r"[\s.]+$", "", n.lower())
        if key not in seen:
            seen.add(key)
            kept.append(n)
    item["notes"] = kept
    return item


def make_physics_item(kind, text, campus, works):
    if kind in ("WORK", "CHECK", "DUE"):
        title, scope, notes, expected = split_work(text)
        return work_item(kind, title, scope, notes, expected, works)
    text = tidy(text)
    notes = []
    # "Chapter 3 Section 3.2.3 (do not read ...)": a trailing parenthetical is a note
    m = re.search(r"\s*\(([^()]{12,})\)\s*$", text)
    if m and kind in ("ACTIVITY", "TOPIC"):
        notes.append(m.group(1).strip()[0].upper() + m.group(1).strip()[1:])
        text = tidy(text[: m.start()])
    return {"kind": kind, "text": text, "scope": None, "notes": notes}


# ---------------------------------------------------------------------------------------
# Algebra: five tables of two weeks, weekday names only
# ---------------------------------------------------------------------------------------

EXERCISES = re.compile(
    r"^(?P<title>.*?\b(?:Exercises|Questions)\b(?:[.,:\s]*(?:pp?|pg)\.?\s*\d+(?:\s*-\s*\d+)?)?)"
    r"[.:,\s]*(?P<list>\d[\d ,.\-–]*)?$",
    re.I,
)
PURE_LIST = re.compile(r"^[\d ,.\-–]+$")


def week_cells(path):
    document = docx.Document(path)
    cells = []
    for table in document.tables:
        for cell in table.rows[0].cells:
            cells.append([p.text for p in cell.paragraphs])
    return cells


def parse_week(paragraphs):
    days, current = {}, None
    for line in paragraphs:
        s = line.replace(" ", " ").strip()
        m = re.match(r"^(Monday|Tuesday|Wednesday|Thursday|Friday)\s*:", s)
        if m:
            current = m.group(1)
            days[current] = []
            continue
        if current is None or not s:
            continue
        if s.startswith("▹"):
            days[current].append(s.lstrip("▹ ").strip())
        elif days[current]:
            days[current][-1] += " " + s  # a wrapped line, or a list under its heading
    return days


def extract_algebra(path, first_week):
    works = Works(algebra_key)
    out = []
    for index, paragraphs in enumerate(week_cells(path)):
        week = first_week + index
        for weekday, lines in parse_week(paragraphs).items():
            items, campus = [], weekday in CAMPUS_WEEKDAYS
            for text in lines:
                text = re.sub(r"\s+", " ", text).strip()
                if not text or re.match(r"Duc in Altum closed", text, re.I):
                    items = None  # the calendar already shows the closure
                    break
                algebra_lines(text, campus, items, works)
            if items is None:
                continue
            out.append({"week": week, "weekday": WEEKDAYS.index(weekday) + 1, "noClass": None, "items": items})
    return finalize(out, works)


def algebra_lines(text, campus, items, works):
    # The last cell ends with the document's sign-off, which wraps onto the last line.
    text = re.sub(r"\s*ENJOY YOUR CHRISTMAS BREAK\s*!?\s*$", "", text).strip()
    if not text:
        return
    if PURE_LIST.match(text) and items and items[-1]["kind"] == "WORK" and not items[-1]["scope"]:
        items[-1]["scope"] = text.strip(" .,")
        return
    low = text.lower()
    if low.startswith("memory work"):
        items.append({"kind": "ACTIVITY", "text": "Memory Work", "scope": None, "notes": []})
        return
    if low.startswith("preview"):
        items.append({"kind": "READ", "text": tidy(text), "scope": None, "notes": []})
        return
    check = re.match(r"^(Independent work check|Due)\s*:?\s*(.*)$", text, re.I)
    if check:
        kind = "CHECK" if check.group(1).lower().startswith("independent") else "DUE"
        for piece in algebra_pieces(check.group(2)):
            title, expected = piece
            item = work_item(kind, title, None, [], expected, works)
            items.append(item)
        return
    if re.match(r"^in class\s*:", text, re.I):
        items.append({"kind": "TOPIC", "text": tidy(re.sub(r"^in class\s*:", "", text, flags=re.I)), "scope": None, "notes": []})
        return
    if re.search(r"\b(test|finals?)\b", low) and "exercises" not in low:
        items.append({"kind": "TEST", "text": tidy(text), "scope": None, "notes": []})
        return
    m = EXERCISES.match(text)
    if m and not campus:
        title = tidy(m.group("title"))
        scope = (m.group("list") or "").strip(" .,") or None
        items.append(work_item("WORK", title, scope, [], None, works))
        return
    if re.match(r"^fall semester final preparation", low):
        items.append(work_item("WORK", tidy(text), None, [], None, works))
        return
    items.append({"kind": "TOPIC" if campus else "NOTE", "text": tidy(text), "scope": None, "notes": []})


def algebra_pieces(text):
    """'Lesson 2.5 (23 exercises)', or several: 'Chapter 5 Lessons 5.1 (23 exercises) 5.2 (24 exercises)',
    or one with its list written out: 'Chapter 4. Lesson 4.4 Exercises 1, 3, 5, ...'."""
    text = re.sub(r"\s+", " ", text).strip()
    both = re.fullmatch(r"(.*Final Preparation) ([A-Z]) & ([A-Z])", text)
    if both:  # "Fall Semester Final Preparation A & B" is two pieces of work
        return [(f"{both.group(1)} {both.group(2)}", None), (f"{both.group(1)} {both.group(3)}", None)]
    pairs = re.findall(r"(\d\.\d)\s*\((\d+)\s*exercises\)", text)
    if pairs and re.search(r"Lessons?", text):
        return [("Lesson " + lesson, int(n)) for lesson, n in pairs]
    pieces = []
    for part in re.split(r"(?<=\))\s+", text):
        m = re.search(r"\((\d+)\s*exercises\)", part)
        if m:
            label = tidy(part[: m.start()])
            pieces.append((label if re.search(r"Lesson|Exercises|Review|Cumulative", label) else "Lesson " + label, int(m.group(1))))
            continue
        e = EXERCISES.match(part)
        if e and e.group("list"):
            pieces.append((tidy(e.group("title")), len(problem_numbers(e.group("list")) or []) or None))
        elif tidy(part):
            pieces.append((tidy(part), None))
    return pieces


# ---------------------------------------------------------------------------------------

# Geometry: a spreadsheet, one table per week, a real date above each day's cell
# ---------------------------------------------------------------------------------------
#
# A cell holds one day. Lines marked "•" are headings or lines; lines marked "–" sit under the
# one above. Monday/Wednesday/Friday cells are "Independent work": a heading "Chapter 3", then
# "L2: (1 - 31)" lines (and "Set III", whose problems are numbered from 1 again, apart from
# the lesson's). Tuesday/Thursday cells are "Instruction Day" or "Test Day": memory work, what
# is taught, and an "Independent work check" naming what was assigned, with a count.
#
# Choices made here, and worth knowing:
#   * A lesson's work is titled the way the plan writes it: "Ch. 3 L2". Set III is its own
#     piece of work ("Ch. 3 L2 Set III") because its numbers start again at 1.
#   * "EO" means every odd problem. With a range, "L3 EO (1-54)" is written out (1, 3, ... 53)
#     so the plan can count it; without one ("Algebra Review Every Odd (EO)") it stays text.
#   * A check's counts, "(31 exercises) & (5 exercises)", are one per part assigned, with a
#     trailing one for Set III when there is one. Where the plan cannot count the work
#     (an every-odd list with no range, a Set III with no numbers) the document's count is
#     kept as a note on the check instead.

EVERY_ODD = re.compile(r"\bEvery\s+Od+\b\s*(?:\(\s*EO\s*\))?|\bEO\b", re.I)
RUNNING_LIST = re.compile(r"^(?:Update|Start)\s+your running list", re.I)


def geo_lines(cell):
    """A cell as [[level, text], ...]: level 1 is a '•' line, 2 a '–' line under it, 0 neither.
    A line that only carries on the one above ('& (12 exercises)') is joined to it."""
    lines = []
    for raw in str(cell).replace("\r", "").split("\n"):
        s = raw.replace(" ", " ").strip()
        if not s:
            continue
        level = 0
        if s[0] == "•":
            level, s = 1, s[1:]
        elif s[0] == "–":
            level, s = 2, s[1:]
        s = re.sub(r"\s+", " ", s.replace("–", "-")).strip()
        if not s:
            continue
        if s.startswith("&") and lines:
            lines[-1][1] += " " + s
        else:
            lines.append([level, s])
    return lines


def geo_scope(text):
    """'(1 - 31)' -> '1-31'; '(42 - 45 & 48)' -> '42-45, 48'; 'EO (1-54)' -> '1, 3, ..., 53';
    text that is not numbers is kept as it reads ('Every odd', 'All sets')."""
    t = (text or "").strip()
    t = re.sub(r"^(?:Exercises|Problems)\b\s*", "", t, flags=re.I)
    odd = bool(EVERY_ODD.search(t))
    t = EVERY_ODD.sub(" ", t).replace("&", ",")
    t = re.sub(r"[()]", " ", t)
    t = re.sub(r"\s*-\s*", "-", t)
    t = re.sub(r"\s*,\s*", ", ", re.sub(r"\s+", " ", t)).strip(" ,.;:")
    if not t:
        return "Every odd" if odd else None
    numbers = problem_numbers(t)
    if numbers is None:
        t = t.capitalize() if t.isupper() else t
        return f"Every odd {t}" if odd else t
    return ", ".join(str(n) for n in numbers if n % 2 == 1) if odd else t


def geo_topic(text):
    t = tidy(text)
    t = re.sub(r"^h\.\s*(?=\d)", "Ch. ", t)             # "h. 5 L2 & L3" is Ch. 5
    t = re.sub(r"\b(Ch\.\s*\d+)\.", r"\1", t)           # "Ch. 1. L3" -> "Ch. 1 L3"
    t = re.sub(r"\b(L\d+)\s*-\s*(L\d+)", r"\1-\2", t)   # "L5- L6" -> "L5-L6"
    return t


def geo_title(chapter, section):
    return f"Ch. {chapter} {section}" if chapter else section


def geo_home(lines, works):
    """A Monday/Wednesday/Friday cell: what to write down and what to complete."""
    slots, by_title = [], {}    # slots: ("item", dict) or ("work", title), in the order written
    state = {"chapter": None, "section": None}

    def add(title, scope=None, note=None):
        entry = by_title.get(title)
        if entry is None:
            entry = by_title[title] = {"parts": [], "notes": []}
            slots.append(("work", title))
        if scope:
            entry["parts"].append(scope)
        if note and note not in entry["notes"]:
            entry["notes"].append(note)

    def part(rest, original):
        rest = rest.strip(" ,.;:")
        if not rest:
            return
        if state["section"] is None:
            slots.append(("item", {"kind": "NOTE", "text": tidy(original), "scope": None, "notes": []}))
            return
        base = geo_title(state["chapter"], state["section"])
        set3 = re.match(r"^Set III\b\s*[-:]?\s*(.*)$", rest, re.I)
        if set3:
            tail, note = set3.group(1), None
            if re.search(r"\boptional\b", tail, re.I):
                note, tail = "Optional", re.sub(r"\(?\boptional\b\)?", " ", tail, flags=re.I)
            add(base + " Set III", geo_scope(tail), note)
        else:
            add(base, geo_scope(rest))

    def handle(s):
        s = s.strip(" ,.;:")
        if not s:
            return
        if RUNNING_LIST.match(s):
            slots.append(("item", {"kind": "WRITE", "text": tidy(s) + ".", "scope": None, "notes": []}))
            return
        m = re.match(r"^(?:1st|First) Semester Final Prep\.?\s*(.*)$", s, re.I)
        if m:
            alg = re.match(r"^(?:Algebra|Alg\.)\s*Review\s*(.*)$", m.group(1), re.I)
            add("Fall Semester Final Prep" + (" Algebra Review" if alg else ""), geo_scope(alg.group(1) if alg else m.group(1)))
            return
        m = re.match(r"^Chapter\s*(\d+)\s*(.*)$", s, re.I)
        if m:
            state["chapter"], state["section"] = m.group(1), None
            handle(m.group(2))
            return
        m = re.match(r"^Summary and Review\s*(\d+)?\s*[-:]?\s*(.*)$", s, re.I)
        if m:
            if m.group(1):
                state["chapter"] = m.group(1)
            state["section"] = "Summary and Review"
            part(m.group(2), s)
            return
        m = re.match(r"^(?:Algebra|Alg\.)\s*Review\s*[-:]?\s*(.*)$", s, re.I)
        if m:
            state["section"] = "Algebra Review"
            part(m.group(1), s)
            return
        m = re.match(r"^L(\d+)\s*[:.]?\s*(.*)$", s)
        if m:
            state["section"] = f"L{m.group(1)}"
            part(m.group(2), s)
            return
        part(s, s)

    for _, s in lines:
        if re.fullmatch(r"ind\w*pendent work", s, re.I):
            continue
        handle(s)

    items = []
    for kind, value in slots:
        if kind == "item":
            items.append(value)
            continue
        parts = by_title[value]["parts"]
        numeric = [p for p in parts if problem_numbers(p) is not None]
        words = [p for p in parts if problem_numbers(p) is None]
        scope = ", ".join(numeric) if numeric else (words[0] if words else None)
        item = work_item("WORK", value, scope, by_title[value]["notes"] + [w for w in words if w != scope], None, works)
        works.parts.setdefault(item["work"], []).extend(parts)
        items.append(item)
    return items


def split_amp(text):
    """Split on '&' outside parentheses: '(36 exercises & 20 exercises)' stays whole."""
    parts, depth, current = [], 0, ""
    for ch in text:
        depth += (ch == "(") - (ch == ")" and depth > 0)
        if ch == "&" and depth == 0:
            parts.append(current)
            current = ""
        else:
            current += ch
    parts.append(current)
    return [p.strip() for p in parts if p.strip()]


def geo_piece(text):
    counts = [int(n) for n in re.findall(r"(\d+)\s*exercises?\b", text, re.I)]
    scope = re.search(r"\(\s*(\d[\d\s,\-]*?)\s*\)", text)
    label = re.sub(r"\([^)]*\)", " ", text)
    label = EVERY_ODD.sub(" ", re.sub(r"\b\d+\s*exercises?\b", " ", label, flags=re.I))
    return {"label": tidy(label), "counts": counts, "scope": geo_scope(scope.group(1)) if scope else None}


def geo_resolve(label, context_chapter, works):
    """'L3', 'Ch. 4 L1', 'Summary and Review 4', 'Algebra Review EO' -> (chapter, section).
    A label with no chapter takes the heading's, else the chapter of the latest matching work."""
    chapter = None
    m = re.search(r"\b(?:Ch\.?|Chapter)\s*(\d+)", label, re.I)
    if m:
        chapter = m.group(1)
    section = None
    m = re.search(r"\bL(\d+)\b", label)
    if m:
        section = f"L{m.group(1)}"
    elif re.search(r"Summary and Review", label, re.I):
        section = "Summary and Review"
        m = re.search(r"Review\s*(\d+)", label, re.I)
        if m and chapter is None:
            chapter = m.group(1)
    elif re.search(r"\b(?:Algebra|Alg\.)\s*Review", label, re.I):
        section = "Algebra Review"
    if section and chapter is None:
        chapter = context_chapter
    if section and chapter is None:
        for title in reversed(list(works.titles.values())):
            m = re.fullmatch(rf"Ch\. (\d+) {re.escape(section)}", title)
            if m:
                chapter = m.group(1)
                break
    return chapter, section


def geo_check(title, scope, expected, works):
    found = works.find(title)
    countable = bool(problem_numbers(scope)) or bool(works.assigned.get(found or title))
    notes = []
    if expected is not None and not countable:
        notes.append(f"{expected} exercise" + ("" if expected == 1 else "s"))
        expected = None
    return work_item("CHECK", title, scope, notes, expected, works)


def geo_checks(text, context_chapter, works):
    """One line under 'Independent work check': 'Ch. 6 L1 (10 exercises) & (11 exercises) & 1 exercise'."""
    text = re.sub(r"\(\s*\d+\s*sets?\s*,\s*", "(", text)  # "(3 sets, 36 exercises)"
    groups = []
    for piece in (geo_piece(p) for p in split_amp(text)):
        if not piece["label"]:
            if groups:
                groups[-1]["counts"] += piece["counts"]
        elif re.fullmatch(r"Set III", piece["label"], re.I) and groups:
            groups[-1]["set3"] = piece
        else:
            groups.append({"label": piece["label"], "counts": list(piece["counts"]), "scope": piece["scope"], "set3": None})

    items = []
    for g in groups:
        chapter, section = geo_resolve(g["label"], context_chapter, works)
        title = geo_title(chapter, section) if section else g["label"]
        found = works.find(title)
        set3_title = title + " Set III"
        set3_found = works.find(set3_title)
        parts = len(works.parts.get(found or title, []))
        counts, set3, set3_expected, base_expected = list(g["counts"]), g["set3"], None, None
        if set3 is not None and set3["counts"] and not counts:
            # "L3 & Set III (29 exercises)": one count for both
            set3_expected = len(works.assigned.get(set3_found or set3_title, ())) or None
            base_expected = set3["counts"][0] - (set3_expected or 0)
        else:
            if set3 is not None:
                set3_expected = sum(set3["counts"]) or None
            elif set3_found and parts and len(counts) == parts + 1:
                set3, set3_expected = {"scope": None}, counts.pop()  # the last count is Set III's
            base_expected = sum(counts) if counts else None
        items.append(geo_check(title, g["scope"], base_expected, works))
        if set3 is not None:
            items.append(geo_check(set3_title, set3["scope"], set3_expected, works))
    return items


def geo_campus(lines, works):
    """A Tuesday/Thursday cell: memory work, instruction, a test, and the independent work check."""
    groups = []
    for level, s in lines:
        if level == 2 and groups:
            groups[-1][1].append(s)
        else:
            groups.append([s, []])
    items = []
    for head, subs in groups:
        low = head.lower().strip(" :")
        if re.fullmatch(r"(?:instruction|test) day", low):
            continue
        if low.startswith("memory work"):
            items.append({"kind": "ACTIVITY", "text": "Memory work", "scope": None, "notes": []})
        elif low.startswith("independent work check"):
            chapter = re.search(r"\b(?:Ch\.?|Chapter)\s*(\d+)", head)
            for s in subs:
                items.extend(geo_checks(s, chapter.group(1) if chapter else None, works))
        elif re.match(r"instruction\b", low):
            rest = geo_topic(re.sub(r"^Instruction\b\s*[:.]?\s*", "", head, flags=re.I))
            subs_t = [geo_topic(s) for s in subs]
            if rest:
                text, notes = "Instruction " + rest, subs_t
            else:
                text, notes = ("Instruction " + " and ".join(subs_t) if subs_t else "Instruction"), []
            items.append({"kind": "TOPIC", "text": text, "scope": None, "notes": notes})
        elif re.match(r"test\b", low) or re.search(r"\bfinal\b", low):
            items.append({"kind": "TEST", "text": tidy(head), "scope": None, "notes": [geo_topic(s) for s in subs]})
        else:
            items.append({"kind": "TOPIC", "text": geo_topic(head), "scope": None, "notes": [geo_topic(s) for s in subs]})
    return items


def extract_geometry(path):
    import openpyxl

    sheet = openpyxl.load_workbook(path, data_only=True).worksheets[0]
    works = Works(lambda title: title.lower())
    works.parts = {}  # title -> the parts it was assigned in, as written ("1-10", "18-29", ...)
    days = []
    for r in range(1, sheet.max_row + 1):
        head = sheet.cell(r, 2).value
        if not (isinstance(head, str) and re.match(r"\s*Week\b", head)):
            continue
        for index in range(5):
            date = sheet.cell(r + 2, 2 + index).value
            cell = sheet.cell(r + 3, 2 + index).value
            assert isinstance(date, datetime.datetime) and date.weekday() == index, (r, index, date)
            if not cell or not str(cell).strip():
                continue
            lines = geo_lines(cell)
            items = geo_campus(lines, works) if index in (1, 3) else geo_home(lines, works)
            if items:
                days.append({"date": date.date().isoformat(), "noClass": None, "items": items})
    return finalize(days, works)


# ---------------------------------------------------------------------------------------


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("layout", choices=["physics", "algebra", "geometry"])
    parser.add_argument("docx", metavar="file", help="the Word plan (physics, algebra) or the spreadsheet (geometry)")
    parser.add_argument("out")
    parser.add_argument("--first-week", type=int, default=7, help="algebra: the instructional week of the first cell (default 7)")
    args = parser.parse_args()

    if args.layout == "physics":
        days = extract_physics(args.docx)
    elif args.layout == "algebra":
        days = extract_algebra(args.docx, args.first_week)
    else:
        days = extract_geometry(args.docx)
    items = [i for d in days for i in d["items"]]
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump({"layout": args.layout, "source": args.docx.replace("\\", "/").split("/")[-1], "days": days}, f, ensure_ascii=False, indent=1)
    kinds = {}
    for i in items:
        kinds[i["kind"]] = kinds.get(i["kind"], 0) + 1
    print(f"{len(days)} days, {len(items)} lines -> {args.out}")
    print("lines by kind:", dict(sorted(kinds.items(), key=lambda kv: -kv[1])))
    echoes = [i for i in items if i["kind"] in ("CHECK", "DUE")]
    print(f"checks and due lines: {len(echoes)}, matched to work assigned in this plan: {sum(1 for i in echoes if i.get('_matched'))}")
    for d in days:
        for i in d["items"]:
            if i["kind"] in ("CHECK", "DUE") and not i.get("_matched"):
                when = d.get("date") or f"week {d['week']} day {d['weekday']}"
                print(f"  not matched ({when}): {i['kind']} {i['work']!r}")


if __name__ == "__main__":
    sys.exit(main())
