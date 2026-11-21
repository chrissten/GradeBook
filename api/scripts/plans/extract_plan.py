#!/usr/bin/env python3
"""Reads one of the school's Word lesson plans and writes it as JSON for load-plan.ts.

    python extract_plan.py physics "Introductory Physics - Mr Stehno.docx" physics.json
    python extract_plan.py algebra "Math - Algebra 2 Lesson Plan - Mr Stehno.docx" algebra.json

Two layouts, because the two teachers' plans are laid out differently:

  physics   headings ("Week 7 - Oct 5 - Oct 9", "Monday, Oct 5 (At Home)") followed by
            "▹ Verb: thing" lines with sub-notes. Dates are in the document.
  algebra   five tables, each holding two weeks side by side, with weekday names only
            ("Monday:", "Tuesday:"). The cells in order are instructional weeks
            FIRST_WEEK, FIRST_WEEK+1, ... so the output carries week and weekday, and the
            loader finds the dates from the school calendar.

This is a one-off bridge, not a product feature: it reads these two documents as they stand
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


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("layout", choices=["physics", "algebra"])
    parser.add_argument("docx")
    parser.add_argument("out")
    parser.add_argument("--first-week", type=int, default=7, help="algebra: the instructional week of the first cell (default 7)")
    args = parser.parse_args()

    days = extract_physics(args.docx) if args.layout == "physics" else extract_algebra(args.docx, args.first_week)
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
