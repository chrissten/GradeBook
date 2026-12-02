import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api, download } from "../api/client";
import { formatDay, formatRange, today } from "../api/calendar";
import {
  KINDS,
  KIND_ORDER,
  addDays,
  countText,
  isWorkKind,
  itemTitle,
  weekStart,
} from "../api/plans";
import type {
  CalendarYear,
  PlanDay,
  PlanItem,
  PlanImportResult,
  PlanItemKind,
  PlanWorkAssignment,
  PlanWorkLine,
  PlanWorkSummary,
  SchoolClass,
  Term,
} from "../api/types";
import { inPeriod, planRange, resolvePeriod, type PeriodChoice } from "../api/periods";
import { PeriodPicker } from "../components/PeriodPicker";
import { Dialog, Field, Spinner, errorMessage, useAsync, useToast } from "../components/common";
import { typeChip } from "../components/DayTypeChip";

/// A class's lesson plan, a week at a time, laid against the school calendar: the calendar
/// says whether a date is on campus, at home or closed, and the plan says what the class does
/// on it. Checks and due dates take their size from the work they refer to, so "(22
/// exercises)" is counted, never typed.
export function ClassPlan() {
  const { classId } = useParams();
  const toast = useToast();
  const [start, setStart] = useState(() => weekStart(today()));
  /// A class is one thing for the whole year; this chooses how much of its plan is on the screen.
  /// A week keeps the buttons below; a quarter, a semester or the year lists every week in it.
  const [choice, setChoice] = useState<PeriodChoice>({ scope: "week" });
  const [editing, setEditing] = useState<string | null>(null);
  const [savedSentences, setSavedSentences] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [editingWork, setEditingWork] = useState<{ id: string; title: string } | null>(null);
  /// `?work=<id>` opens a piece of work and `?date=<day>` goes to that week, so the gradebook (and a
  /// link anywhere else) can land on exactly what it means.
  const [params, setParams] = useSearchParams();

  const schoolClass = useAsync(
    async () => (await api<{ classes: SchoolClass[] }>("/classes")).classes.find((c) => c.id === classId) ?? null,
    [classId],
  );
  const termList = useAsync(() => api<{ terms: Term[] }>("/terms").catch(() => ({ terms: [] as Term[] })), []);
  const terms = termList.data?.terms ?? [];
  const period = resolvePeriod(choice, terms);
  const weekly = period.scope === "week";
  const range = weekly ? { from: start, to: addDays(start, 6) } : planRange(period, terms);
  const plan = useAsync(
    () => api<{ days: PlanDay[] }>(`/classes/${classId}/plan?from=${range.from}&to=${range.to}`),
    [classId, range.from, range.to],
  );
  const work = useAsync(() => api<{ work: PlanWorkSummary[] }>(`/classes/${classId}/plan/work`), [classId]);
  const sentences = useAsync(() => api<{ snippets: string[] }>("/plan/snippets"), []);

  const wantedWork = params.get("work");
  const wantedDate = params.get("date");
  useEffect(() => {
    if (wantedDate && /^\d{4}-\d{2}-\d{2}$/.test(wantedDate)) setStart(weekStart(wantedDate));
    if (wantedWork && work.data) {
      const found = work.data.work.find((w) => w.id === wantedWork);
      if (found) setEditingWork(found);
    }
    if (wantedDate || (wantedWork && work.data)) setParams({}, { replace: true });
  }, [wantedWork, wantedDate, work.data, setParams]);

  if (plan.loading && !plan.data) return <Spinner />;
  if (plan.error) return <div className="notice error">{plan.error}</div>;

  // Monday to Friday: the school week. A weekend never has a plan.
  const days = (plan.data?.days ?? []).filter((d) => d.weekday >= 1 && d.weekday <= 5);
  const week = days.find((d) => d.week)?.week ?? null;
  // Every day of a week shares its state: families see all of it or none of it.
  const published = days.some((d) => d.published);
  const planned = days.some((d) => d.items.length > 0 || d.noClass);
  const workTitles = (work.data?.work ?? []).map((w) => w.title);
  // The work list follows the same choice: what is assigned or due in it (work with no date only
  // under the whole year).
  const weekPeriod = { ...period, from: start, to: addDays(start, 6) };
  const shownWork = (work.data?.work ?? []).filter((w) =>
    weekly
      ? inPeriod(w.assignedOn, weekPeriod) || inPeriod(w.dueOn, weekPeriod)
      : period.scope === "year" || inPeriod(w.assignedOn, period) || inPeriod(w.dueOn, period),
  );
  // Weeks, for a stretch longer than one: each week's school days under its own heading.
  const weeks = new Map<string, PlanDay[]>();
  for (const d of days) {
    const key = weekStart(d.date);
    weeks.set(key, [...(weeks.get(key) ?? []), d]);
  }

  async function publish(on: boolean, through: boolean) {
    const friday = addDays(start, 5);
    try {
      const result = await api<{ changed: number }>(`/classes/${classId}/plan/publication`, {
        method: "POST",
        body: { from: through ? addDays(friday, -399) : addDays(start, 1), to: friday, published: on },
      });
      toast.show(
        result.changed === 0
          ? "Nothing changed."
          : on
            ? `Published ${result.changed} ${result.changed === 1 ? "week" : "weeks"} to families.`
            : `Took ${result.changed} ${result.changed === 1 ? "week" : "weeks"} back from families.`,
      );
      plan.refresh();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  const refresh = () => {
    plan.refresh();
    work.refresh();
  };

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">
            <Link to="/classes">Classes</Link> / <Link to={`/classes/${classId}`}>{schoolClass.data?.name ?? "Class"}</Link>
          </div>
          <h1>Lesson plan</h1>
          <div className="small muted">
            {weekly ? (
              <>
                {week ? `Week ${week} · ` : ""}
                {formatRange(addDays(start, 1), addDays(start, 5))}
              </>
            ) : (
              <>
                {period.label} · {formatRange(range.from, range.to)}
              </>
            )}
          </div>
        </div>
        <div className="row wrap">
          {weekly && (
            <>
              <button className="secondary" onClick={() => setStart(addDays(start, -7))} aria-label="Previous week">
                ‹ Previous
              </button>
              <button className="secondary" onClick={() => setStart(weekStart(today()))}>
                This week
              </button>
              <button className="secondary" onClick={() => setStart(addDays(start, 7))} aria-label="Next week">
                Next ›
              </button>
              <input
                type="date"
                style={{ width: 160 }}
                aria-label="Go to a date"
                value={addDays(start, 1)}
                onChange={(e) => e.target.value && setStart(weekStart(e.target.value))}
              />
            </>
          )}
          <button className="secondary" onClick={() => setImporting(true)}>
            Import plan file
          </button>
          <button onClick={() => setExporting(true)}>Download…</button>
        </div>
      </div>

      <div className="card" style={{ padding: "10px 14px" }}>
        <PeriodPicker value={choice} terms={terms} onChange={setChoice} hideWeekControls />
      </div>

      {weekly && (
      <div className="card row spread wrap" style={{ gap: 10, alignItems: "center" }}>
        <div>
          <span className={`chip ${published ? "" : "pending"}`}>{published ? "Published to families" : "Draft"}</span>{" "}
          <span className="small muted">
            {!planned
              ? "Nothing is planned this week yet."
              : published
                ? "Families can read this week. What you save here is live."
                : "Teachers and administrators can read this week. Families cannot until it is published."}
          </span>
        </div>
        {planned && (
          <div className="row wrap" style={{ gap: 6 }}>
            <button className="secondary small" onClick={() => publish(!published, false)}>
              {published ? "Unpublish this week" : "Publish this week"}
            </button>
            {!published && (
              <button
                className="ghost small"
                title="Publish this week and every earlier week that has a plan"
                onClick={() => publish(true, true)}
              >
                Publish everything through this week
              </button>
            )}
          </div>
        )}
      </div>
      )}

      {[...weeks.entries()].map(([weekKey, weekDays]) => {
        const weekNumber = weekDays.find((d) => d.week)?.week;
        return (
          <div key={weekKey} className="stack" style={{ gap: 8 }}>
            {!weekly && (
              <h2 style={{ margin: "12px 0 0" }}>
                {weekNumber ? `Week ${weekNumber} · ` : ""}
                {formatRange(addDays(weekKey, 1), addDays(weekKey, 5))}
              </h2>
            )}
            <div className="plan-days">
              {weekDays.map((day) =>
                editing === day.date ? (
                  <DayEditor
                    key={day.date}
                    classId={classId!}
                    day={day}
                    workTitles={workTitles}
                    sentences={sentences.data?.snippets ?? []}
                    onCancel={() => setEditing(null)}
                    onSaved={() => {
                      setEditing(null);
                      refresh();
                    }}
                  />
                ) : (
                  <DayCard key={day.date} day={day} onEdit={() => setEditing(day.date)} onOpenWork={setEditingWork} />
                ),
              )}
            </div>
          </div>
        );
      })}

      <div className="card">
        <div className="row spread">
          <h2 style={{ margin: 0 }}>
            Work in this class
            {!(period.scope === "year") && (
              <span className="small muted"> · {weekly ? `week of ${formatDay(addDays(start, 1))}` : period.label}</span>
            )}
          </h2>
          <button className="ghost small" onClick={() => setSavedSentences(true)}>
            My saved sentences
          </button>
        </div>
        {shownWork.length === 0 ? (
          <div className="small muted" style={{ marginTop: 8 }}>
            {(work.data?.work.length ?? 0) === 0
              ? "Pieces of work appear here once a plan names them. Each is assigned on one day and checked or collected on another."
              : "No work is assigned or due in this stretch. Choose the whole year to see all of it."}
          </div>
        ) : (
          <table className="list" style={{ marginTop: 10 }}>
            <thead>
              <tr>
                <th>Work</th>
                <th>ID</th>
                <th>Assigned</th>
                <th>Due</th>
                <th>Size</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shownWork.map((w) => (
                <tr key={w.id} className="clickable" onClick={() => setEditingWork(w)}>
                  <td>{w.title}</td>
                  <td className="small" style={{ fontFamily: "ui-monospace, monospace", whiteSpace: "nowrap" }}>
                    {w.code ?? <span className="muted">—</span>}
                  </td>
                  <td>{w.assignedOn ? formatDay(w.assignedOn) : <span className="muted">—</span>}</td>
                  <td>{w.dueOn ? formatDay(w.dueOn) : <span className="muted">—</span>}</td>
                  <td title={w.shown ?? undefined}>{countText(w.count) || <span className="muted">—</span>}</td>
                  <td style={{ textAlign: "right" }}>
                    <button className="ghost small" aria-label={`Edit ${w.title}`}>
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {editingWork && (
        <WorkDialog
          classId={classId!}
          work={editingWork}
          onClose={() => setEditingWork(null)}
          onGoTo={(date) => {
            setEditingWork(null);
            setStart(weekStart(date));
          }}
          onSaved={() => {
            setEditingWork(null);
            refresh();
          }}
        />
      )}

      {importing && (
        <ImportDialog
          classId={classId!}
          onClose={() => setImporting(false)}
          onLoaded={(first) => {
            setImporting(false);
            if (first) setStart(weekStart(first));
            refresh();
          }}
        />
      )}

      {exporting && (
        <ExportDialog
          classId={classId!}
          className={schoolClass.data?.name ?? "Class"}
          start={start}
          onClose={() => setExporting(false)}
        />
      )}

      {savedSentences && (
        <SentencesDialog
          sentences={sentences.data?.snippets ?? []}
          onClose={() => setSavedSentences(false)}
          onSaved={() => {
            setSavedSentences(false);
            sentences.refresh();
          }}
        />
      )}
    </div>
  );
}

/* --- One day, as read ------------------------------------------------------- */

const isLesson = (day: PlanDay) => day.type === "CAMPUS" || day.type === "HOMESCHOOL";

function DayCard({
  day,
  onEdit,
  onOpenWork,
}: {
  day: PlanDay;
  onEdit: () => void;
  onOpenWork: (work: { id: string; title: string; code: string | null }) => void;
}) {
  const lesson = isLesson(day);
  return (
    <div className="card plan-day">
      <div className="row spread">
        <div className="row" style={{ gap: 10 }}>
          <h3 style={{ margin: 0 }}>{formatDay(day.date, true).replace(/, \d{4}$/, "")}</h3>
          {typeChip(day)}
        </div>
        {lesson && (
          <button className="ghost small" onClick={onEdit}>
            {day.items.length || day.noClass ? "Edit" : "Plan this day"}
          </button>
        )}
      </div>

      {day.noClass && <div className="notice warn" style={{ marginTop: 10 }}>No class: {day.noClass}</div>}

      {day.items.length > 0 && (
        <ul className="plan-lines">
          {day.items.map((item) => (
            <ItemLine key={item.id} item={item} onOpenWork={onOpenWork} />
          ))}
        </ul>
      )}
      {lesson && day.items.length === 0 && !day.noClass && (
        <div className="small muted" style={{ marginTop: 8 }}>
          Nothing planned yet.
        </div>
      )}
    </div>
  );
}

function ItemLine({
  item,
  onOpenWork,
}: {
  item: PlanItem;
  onOpenWork: (work: { id: string; title: string; code: string | null }) => void;
}) {
  const size = countText(item.count);
  return (
    <li>
      <div>
        <strong>{KINDS[item.kind].label}:</strong>{" "}
        {item.work ? (
          <button
            className="linklike"
            title="Open this work: its name, days and problems, and where it is in the gradebook"
            onClick={() => onOpenWork(item.work!)}
          >
            {itemTitle(item)}
          </button>
        ) : (
          itemTitle(item)
        )}
        {item.kind === "WORK" && item.scope && <span className="muted"> — {item.scope}</span>}
        {item.kind !== "WORK" && isWorkKind(item.kind) && item.scope && !size && (
          <span className="muted"> — {item.scope}</span>
        )}
        {size && (
          <span className="chip plan-count" title={item.shown ?? undefined}>
            {size}
          </span>
        )}
        {item.work?.code && (
          <span className="small muted" style={{ fontFamily: "ui-monospace, monospace", marginLeft: 8 }} title="Assignment ID">
            [{item.work.code}]
          </span>
        )}
      </div>
      {item.notes.map((note, i) => (
        <div key={i} className="small muted plan-note">
          {note}
        </div>
      ))}
      {item.warnings.map((warning) => (
        <div key={warning} className="small plan-warn">
          Check the problem list: {warning}.
        </div>
      ))}
    </li>
  );
}

/* --- One day, being edited -------------------------------------------------- */

interface Draft {
  key: number;
  kind: PlanItemKind;
  text: string;
  work: string;
  scope: string;
  notes: string;
}

let nextKey = 1;
const draftOf = (item: PlanItem): Draft => ({
  key: nextKey++,
  kind: item.kind,
  text: item.text,
  work: item.work?.title ?? "",
  scope: item.scope ?? "",
  notes: item.notes.join("\n"),
});

function DayEditor({
  classId,
  day,
  workTitles,
  sentences,
  onCancel,
  onSaved,
}: {
  classId: string;
  day: PlanDay;
  workTitles: string[];
  sentences: string[];
  onCancel: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [drafts, setDrafts] = useState<Draft[]>(() => day.items.map(draftOf));
  const [noClass, setNoClass] = useState(day.noClass !== null);
  const [reason, setReason] = useState(day.noClass ?? "");
  const [saving, setSaving] = useState(false);

  const firstKind: PlanItemKind = day.type === "CAMPUS" ? "TOPIC" : "READ";
  const change = (key: number, patch: Partial<Draft>) =>
    setDrafts((list) => list.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const move = (index: number, by: number) =>
    setDrafts((list) => {
      const next = [...list];
      const to = index + by;
      if (to < 0 || to >= next.length) return list;
      [next[index], next[to]] = [next[to]!, next[index]!];
      return next;
    });

  async function save() {
    setSaving(true);
    try {
      await api(`/classes/${classId}/plan/days/${day.date}`, {
        method: "PUT",
        body: {
          noClass: noClass ? reason.trim() || "No class" : null,
          items: drafts.map((d) => ({
            kind: d.kind,
            ...(isWorkKind(d.kind)
              ? { work: d.work, scope: d.scope.trim() || null }
              : { text: d.text }),
            notes: d.notes.split("\n"),
          })),
        },
      });
      toast.show("Saved.");
      onSaved();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
      setSaving(false);
    }
  }

  return (
    <div className="card plan-day plan-editing">
      <div className="row spread">
        <div className="row" style={{ gap: 10 }}>
          <h3 style={{ margin: 0 }}>{formatDay(day.date, true).replace(/, \d{4}$/, "")}</h3>
          {typeChip(day)}
        </div>
      </div>

      <label className="row small" style={{ gap: 8, margin: "12px 0 4px" }}>
        <input
          type="checkbox"
          style={{ width: "auto" }}
          checked={noClass}
          onChange={(e) => setNoClass(e.target.checked)}
        />
        The class does not meet this day
      </label>
      {noClass && (
        <input
          placeholder="Why (for example: Final exams)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          style={{ marginBottom: 10 }}
        />
      )}

      <datalist id="plan-work-titles">
        {workTitles.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>

      <div className="plan-rows">
        {drafts.map((d, index) => (
          <div key={d.key} className="plan-row">
            <select
              value={d.kind}
              onChange={(e) => change(d.key, { kind: e.target.value as PlanItemKind })}
              aria-label="Kind of line"
            >
              {(["Class day", "At home", "Other"] as const).map((group) => (
                <optgroup key={group} label={group}>
                  {KIND_ORDER.filter((k) => KINDS[k].group === group).map((k) => (
                    <option key={k} value={k}>
                      {KINDS[k].label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>

            {isWorkKind(d.kind) ? (
              <div className="plan-fields">
                <input
                  list="plan-work-titles"
                  placeholder="Which work (for example: Lesson 2.6 Exercises)"
                  value={d.work}
                  onChange={(e) => change(d.key, { work: e.target.value })}
                  aria-label="Work"
                />
                <input
                  placeholder={
                    d.kind === "WORK"
                      ? "Problems or part: 1, 3, 5, 9–21 · 3–37 odds, 39, 41 · #1–5 · first half"
                      : "Leave blank to use everything that was assigned"
                  }
                  value={d.scope}
                  onChange={(e) => change(d.key, { scope: e.target.value })}
                  aria-label="Problems"
                />
              </div>
            ) : (
              <input
                placeholder="What it is"
                value={d.text}
                onChange={(e) => change(d.key, { text: e.target.value })}
                aria-label="Text"
              />
            )}

            <textarea
              className="plan-notes"
              rows={Math.max(1, Math.min(4, d.notes.split("\n").length))}
              placeholder="Notes under this line, one per line (optional)"
              value={d.notes}
              onChange={(e) => change(d.key, { notes: e.target.value })}
              aria-label="Notes"
            />

            <div className="row plan-actions">
              {sentences.length > 0 && (
                <select
                  value=""
                  aria-label="Add a saved sentence"
                  onChange={(e) => {
                    if (!e.target.value) return;
                    change(d.key, { notes: d.notes ? `${d.notes}\n${e.target.value}` : e.target.value });
                  }}
                  style={{ maxWidth: 190 }}
                >
                  <option value="">Add a saved sentence…</option>
                  {sentences.map((s) => (
                    <option key={s} value={s}>
                      {s.length > 60 ? `${s.slice(0, 57)}…` : s}
                    </option>
                  ))}
                </select>
              )}
              <span style={{ marginLeft: "auto" }} />
              <button className="ghost small" onClick={() => move(index, -1)} disabled={index === 0} aria-label="Move up">
                ↑
              </button>
              <button
                className="ghost small"
                onClick={() => move(index, 1)}
                disabled={index === drafts.length - 1}
                aria-label="Move down"
              >
                ↓
              </button>
              <button
                className="ghost small"
                onClick={() => setDrafts((list) => list.filter((x) => x.key !== d.key))}
                aria-label="Remove this line"
              >
                Remove
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="row" style={{ marginTop: 12 }}>
        <button
          className="secondary"
          onClick={() =>
            setDrafts((list) => [
              ...list,
              { key: nextKey++, kind: firstKind, text: "", work: "", scope: "", notes: "" },
            ])
          }
        >
          + Add a line
        </button>
        <span style={{ marginLeft: "auto" }} />
        <button className="secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button onClick={save} disabled={saving}>
          Save day
        </button>
      </div>
    </div>
  );
}

/* --- Download as Word -------------------------------------------------------- */

/* --- One piece of work ------------------------------------------------------- */

/// A piece of work, opened from the class's list: its name, and every line that mentions it
/// (assigned on one day, checked or due on another) with the day and the problems on each.
/// Changing a day moves the line in the lesson plan; a name change shows everywhere at once.
/// A check or due line left blank counts everything assigned. A work with no assigned day or
/// no due day can be given one here.
function WorkDialog({
  classId,
  work,
  onClose,
  onGoTo,
  onSaved,
}: {
  classId: string;
  work: { id: string; title: string; code?: string | null };
  onClose: () => void;
  onGoTo: (date: string) => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const loaded = useAsync(
    () =>
      api<{ work: PlanWorkSummary; lines: PlanWorkLine[]; assignments: PlanWorkAssignment[] }>(
        `/classes/${classId}/plan/work/${work.id}`,
      ),
    [classId, work.id],
  );
  const [title, setTitle] = useState(work.title);
  const [code, setCode] = useState<string | null>(null);
  const [scopes, setScopes] = useState<Record<string, string>>({});
  const [dates, setDates] = useState<Record<string, string>>({});
  const [newAssigned, setNewAssigned] = useState("");
  const [newDue, setNewDue] = useState("");
  const [saving, setSaving] = useState(false);

  const lines = loaded.data?.lines ?? [];
  const typed = (line: PlanWorkLine) => scopes[line.id] ?? line.scope ?? "";
  const dayOf = (line: PlanWorkLine) => dates[line.id] || line.date;
  const scopeChanged = (line: PlanWorkLine) => typed(line).trim() !== (line.scope ?? "").trim();
  const dateChanged = (line: PlanWorkLine) => dayOf(line) !== line.date;
  const changed = lines.filter((line) => scopeChanged(line) || dateChanged(line));
  const renamed = title.trim() !== work.title && title.trim() !== "";
  const hasAssigned = lines.some((l) => l.kind === "WORK");
  const hasDue = lines.some((l) => l.kind === "CHECK" || l.kind === "DUE");
  const adds = [
    ...(newAssigned ? [{ kind: "WORK", date: newAssigned }] : []),
    ...(newDue ? [{ kind: "DUE", date: newDue }] : []),
  ];
  const currentCode = loaded.data?.work.code ?? work.code ?? "";
  const typedCode = (code ?? currentCode).trim();
  const recoded = code !== null && typedCode !== currentCode && typedCode !== "";
  const nothingToSave = !renamed && !recoded && changed.length === 0 && adds.length === 0;

  // A check or due day before the first assigned day is probably a slip, though it is allowed.
  const assignedDays = [...lines.filter((l) => l.kind === "WORK").map(dayOf), ...(newAssigned ? [newAssigned] : [])].sort();
  const firstAssigned = assignedDays[0];
  const early = (day: string, kind: PlanItemKind) => kind !== "WORK" && !!firstAssigned && !!day && day < firstAssigned;

  async function save() {
    setSaving(true);
    try {
      await api(`/classes/${classId}/plan/work/${work.id}`, {
        method: "PATCH",
        body: {
          ...(renamed ? { title } : {}),
          ...(recoded ? { code: typedCode } : {}),
          ...(changed.length
            ? {
                lines: changed.map((line) => ({
                  id: line.id,
                  ...(scopeChanged(line) ? { scope: typed(line).trim() || null } : {}),
                  ...(dateChanged(line) ? { date: dayOf(line) } : {}),
                })),
              }
            : {}),
          ...(adds.length ? { add: adds } : {}),
        },
      });
      toast.show("Saved.");
      onSaved();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
      setSaving(false);
    }
  }

  const assignmentChanged = changed.some((c) => c.kind === "WORK" && scopeChanged(c));

  return (
    <Dialog
      title="Edit this work"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button onClick={save} disabled={saving || nothingToSave || loaded.loading}>
            {saving ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <Field label="Name" hint="A new name shows everywhere this work appears.">
        <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Name" maxLength={200} />
      </Field>
      <Field
        label="Assignment ID"
        hint="Names this work in the gradebook, the homework dropbox and your folders of scans. It stays the same when you rename the work. Changing it does not move anything already filed under the old one."
      >
        <input
          value={code ?? currentCode}
          onChange={(e) => setCode(e.target.value)}
          aria-label="Assignment ID"
          maxLength={80}
          style={{ fontFamily: "ui-monospace, monospace" }}
        />
      </Field>

      <h3 style={{ margin: "16px 0 2px" }}>Where it comes up</h3>
      <div className="small muted">Change a day and the line moves in the lesson plan.</div>
      {loaded.loading && <Spinner />}
      {loaded.error && <div className="notice error">{loaded.error}</div>}
      {lines.map((line) => {
        // A blank check or due line adds up what was assigned, so it is stale once an assignment changes.
        const stale = scopeChanged(line) || (line.kind !== "WORK" && !typed(line).trim() && assignmentChanged);
        const size = countText(line.count);
        return (
          <div key={line.id} className="work-line">
            <div className="row spread" style={{ gap: 8 }}>
              <div>
                <strong>{KINDS[line.kind].label}</strong>
                {stale ? (
                  <span className="small muted"> · counted when saved</span>
                ) : (
                  size && (
                    <span className="chip plan-count" title={line.shown ?? undefined} style={{ marginLeft: 8 }}>
                      {size}
                    </span>
                  )
                )}
              </div>
              <button className="ghost small" onClick={() => onGoTo(line.date)}>
                Go to day
              </button>
            </div>
            <div className="row" style={{ gap: 8, marginTop: 4 }}>
              <input
                type="date"
                style={{ width: 160, flex: "none" }}
                aria-label={`Day for ${KINDS[line.kind].label.toLowerCase()} on ${formatDay(line.date)}`}
                value={dayOf(line)}
                onChange={(e) => setDates({ ...dates, [line.id]: e.target.value })}
              />
              <input
                aria-label={`Problems on ${formatDay(line.date)}`}
                placeholder={line.kind === "WORK" ? "Problems or part: 3–37 odds, 39, 41" : "Leave blank to use everything assigned"}
                value={typed(line)}
                onChange={(e) => setScopes({ ...scopes, [line.id]: e.target.value })}
              />
            </div>
            {early(dayOf(line), line.kind) && (
              <div className="small plan-warn">This day comes before the work is assigned.</div>
            )}
            {!stale &&
              line.warnings.map((warning) => (
                <div key={warning} className="small plan-warn">
                  Check the problem list: {warning}.
                </div>
              ))}
          </div>
        );
      })}

      {!loaded.loading && !loaded.error && !hasAssigned && (
        <div className="work-line">
          <strong>Not assigned on any day yet</strong>
          <div className="row" style={{ gap: 8, marginTop: 4 }}>
            <input
              type="date"
              style={{ width: 160, flex: "none" }}
              aria-label="Assign it on"
              value={newAssigned}
              onChange={(e) => setNewAssigned(e.target.value)}
            />
            <span className="small muted">Pick a day to add it to the plan.</span>
          </div>
        </div>
      )}
      {!loaded.loading && !loaded.error && !hasDue && (
        <div className="work-line">
          <strong>No due day yet</strong>
          <div className="row" style={{ gap: 8, marginTop: 4 }}>
            <input
              type="date"
              style={{ width: 160, flex: "none" }}
              aria-label="Due on"
              value={newDue}
              onChange={(e) => setNewDue(e.target.value)}
            />
            <span className="small muted">Pick a day to add a “Due” line to the plan.</span>
          </div>
          {early(newDue, "DUE") && <div className="small plan-warn">This day comes before the work is assigned.</div>}
        </div>
      )}
      {!loaded.loading && !loaded.error && lines.length === 0 && (
        <div className="small muted">No line mentions this work any more.</div>
      )}

      {(loaded.data?.assignments.length ?? 0) > 0 && (
        <>
          <h3 style={{ margin: "16px 0 6px" }}>In the gradebook</h3>
          {loaded.data!.assignments.map((a) => (
            <div key={a.id} className="work-line row spread" style={{ gap: 8 }}>
              <span>
                {a.gradebookName}
                {a.status !== "PUBLISHED" && <span className="muted"> · {a.status.toLowerCase()}</span>}
              </span>
              <Link to={`/gradebooks/${a.gradebookId}/setup?assignment=${a.id}`}>Open the assignment →</Link>
            </div>
          ))}
          <div className="small muted">Its name and dates come from this plan; points, weight and category are set there.</div>
        </>
      )}
    </Dialog>
  );
}

/* --- Loading a plan file ----------------------------------------------------- */

/// A plan file (the format in docs/plan-format/) loaded into this class: choose the file, see
/// what loading it would do (which days it fills, which it cannot and why, what is worth a second
/// look), then load it. Loading replaces the days the file names and leaves every other day alone.
function ImportDialog({
  classId,
  onClose,
  onLoaded,
}: {
  classId: string;
  onClose: () => void;
  onLoaded: (firstDate: string | null) => void;
}) {
  const toast = useToast();
  const [fileName, setFileName] = useState<string | null>(null);
  const [file, setFile] = useState<unknown>(null);
  const [preview, setPreview] = useState<PlanImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  async function choose(picked: File | undefined) {
    setPreview(null);
    setError(null);
    setFile(null);
    if (!picked) return;
    setFileName(picked.name);
    setWorking(true);
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await picked.text());
      } catch {
        throw new Error("That file is not JSON. A plan file is a .json file, such as one downloaded from this page.");
      }
      setFile(parsed);
      setPreview(
        await api<PlanImportResult>(`/classes/${classId}/plan/import`, { method: "POST", body: { file: parsed, write: false } }),
      );
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setWorking(false);
    }
  }

  async function load() {
    setWorking(true);
    try {
      const result = await api<PlanImportResult>(`/classes/${classId}/plan/import`, {
        method: "POST",
        body: { file, write: true },
      });
      toast.show(`Loaded ${result.dayCount} days.`);
      onLoaded(result.firstDate);
    } catch (caught) {
      setError(errorMessage(caught));
      setWorking(false);
    }
  }

  const list = (title: string, items: string[], tone?: "warn") =>
    items.length > 0 && (
      <details style={{ marginTop: 8 }} open={tone === "warn" || items.length <= 3}>
        <summary>
          {title} · {items.length}
        </summary>
        <ul className="small" style={{ margin: "6px 0 0 18px", padding: 0 }}>
          {items.slice(0, 40).map((item) => (
            <li key={item}>{item}</li>
          ))}
          {items.length > 40 && <li className="muted">…and {items.length - 40} more</li>}
        </ul>
      </details>
    );

  return (
    <Dialog
      title="Import a plan file"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button onClick={load} disabled={working || !preview || preview.dayCount === 0}>
            {working ? "Working…" : preview ? `Load ${preview.dayCount} days` : "Load"}
          </button>
        </>
      }
    >
      <div className="small muted" style={{ marginBottom: 12 }}>
        A plan file is what <strong>Download</strong> gives you with the plan file option, or one written
        outside the app. Nothing changes until you press Load, and loading replaces whatever is planned on
        the days the file names. Other days stay as they are.
      </div>
      <input
        type="file"
        accept=".json,application/json"
        aria-label="Plan file"
        onChange={(e) => void choose(e.target.files?.[0])}
      />
      {error && (
        <div className="notice error" style={{ marginTop: 12 }}>
          {error}
        </div>
      )}
      {preview && (
        <div style={{ marginTop: 14 }}>
          <div>
            <strong>{fileName}</strong>
          </div>
          <div style={{ marginTop: 4 }}>
            {preview.dayCount === 0 ? (
              "Nothing in it can be loaded."
            ) : (
              <>
                Fills <strong>{preview.dayCount}</strong> lesson days ({formatDay(preview.firstDate!)} to{" "}
                {formatDay(preview.lastDate!)}) with {preview.lines} lines.
              </>
            )}
          </div>
          {preview.publishedDays > 0 && (
            <div className="notice warn" style={{ marginTop: 8 }}>
              {preview.publishedDays} of these days are in weeks already published, so loading changes what
              families read.
            </div>
          )}
          {list("Cannot be loaded, left out", preview.skipped, preview.skipped.length ? "warn" : undefined)}
          {list("Worth a second look in a problem list", preview.warnings, "warn")}
          {list("Counts that disagree with the document it came from", preview.mismatches, "warn")}
          {list("Worth knowing", preview.observations)}
        </div>
      )}
    </Dialog>
  );
}

type Choice = "week" | "dates" | "year";
type Format = "word" | "file";

/// The plan as a Word document to hand to students and families: the week on screen, a stretch
/// of weeks, or the whole school year. The server leaves out weeks with no school or nothing
/// planned yet, and says so if that is everything.
function ExportDialog({
  classId,
  className,
  start,
  onClose,
}: {
  classId: string;
  className: string;
  start: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const years = useAsync(() => api<{ years: CalendarYear[] }>("/calendar/years"), []);
  const monday = addDays(start, 1);
  const friday = addDays(start, 5);
  const [choice, setChoice] = useState<Choice>("week");
  const [format, setFormat] = useState<Format>("word");
  const [withIds, setWithIds] = useState(true);
  const [from, setFrom] = useState(monday);
  const [to, setTo] = useState(addDays(start, 26));
  const [working, setWorking] = useState(false);

  const all = years.data?.years ?? [];
  const year = all.find((y) => y.firstDay <= monday && monday <= y.lastDay) ?? all[all.length - 1] ?? null;

  const [first, last] =
    choice === "week" ? [monday, friday] : choice === "dates" ? [from, to] : year ? [year.firstDay, year.lastDay] : ["", ""];
  const problem = !first || !last ? "Choose the dates." : last < first ? "The last date comes before the first." : null;

  async function go() {
    setWorking(true);
    try {
      const stem = `${className.replace(/[^a-z0-9]+/gi, "-")}-lesson-plan`;
      await download(
        format === "word"
          ? `/classes/${classId}/plan/export.docx?from=${first}&to=${last}${withIds ? "" : "&ids=0"}`
          : `/classes/${classId}/plan/export.json?from=${first}&to=${last}`,
        format === "word" ? `${stem}.docx` : `${stem}.plan.json`,
      );
      onClose();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
      setWorking(false);
    }
  }

  const option = (value: Choice, label: string, disabled = false) => (
    <label className="row" style={{ gap: 8, marginBottom: 8, opacity: disabled ? 0.5 : 1 }}>
      <input
        type="radio"
        name="export-range"
        style={{ width: "auto" }}
        checked={choice === value}
        disabled={disabled}
        onChange={() => setChoice(value)}
      />
      {label}
    </label>
  );

  return (
    <Dialog
      title="Download the plan"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button onClick={go} disabled={working || !!problem}>
            {working ? "Making it…" : "Download"}
          </button>
        </>
      }
    >
      <div className="stack" style={{ gap: 6, marginBottom: 12 }}>
        <label className="row" style={{ gap: 8, alignItems: "flex-start" }}>
          <input
            type="radio"
            name="export-format"
            style={{ width: "auto", marginTop: 4 }}
            checked={format === "word"}
            onChange={() => setFormat("word")}
          />
          <span>
            <strong>Word document</strong>
            <span className="small muted" style={{ display: "block" }}>
              One page for each week, Monday to Friday, ready to print or send. Weeks with no school, or with
              nothing planned yet, are left out. Open it in Word to change anything before you share it.
            </span>
          </span>
        </label>
        <label className="row" style={{ gap: 8, alignItems: "flex-start" }}>
          <input
            type="radio"
            name="export-format"
            style={{ width: "auto", marginTop: 4 }}
            checked={format === "file"}
            onChange={() => setFormat("file")}
          />
          <span>
            <strong>Plan file</strong>
            <span className="small muted" style={{ display: "block" }}>
              The plan as a text file (JSON) you can edit outside the app, with an editor or an assistant, and
              bring back with <em>Import plan file</em>.
            </span>
          </span>
        </label>
      </div>
      {format === "word" && (
        <label className="row" style={{ gap: 8, margin: "0 0 12px 26px", alignItems: "flex-start" }}>
          <input
            type="checkbox"
            style={{ width: "auto", marginTop: 4 }}
            checked={withIds}
            onChange={(e) => setWithIds(e.target.checked)}
          />
          <span>
            <strong>Show assignment IDs (teacher copy)</strong>
            <span className="small muted" style={{ display: "block" }}>
              Each piece of work is followed by its ID in [brackets]. Untick this for a copy to give to students and
              families, who never see the IDs on the site.
            </span>
          </span>
        </label>
      )}
      {option("week", `This week: ${formatRange(monday, friday)}`)}
      {option("dates", "A stretch of weeks")}
      {choice === "dates" && (
        <div className="row wrap" style={{ margin: "0 0 10px 26px", gap: 8 }}>
          <input type="date" style={{ width: 160 }} aria-label="First date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <span className="muted">to</span>
          <input type="date" style={{ width: 160 }} aria-label="Last date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      )}
      {option("year", year ? `The whole school year: ${year.name}` : "The whole school year", !year)}
      {problem && choice === "dates" && <div className="notice warn">{problem}</div>}
    </Dialog>
  );
}

/* --- My saved sentences ----------------------------------------------------- */

function SentencesDialog({
  sentences,
  onClose,
  onSaved,
}: {
  sentences: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [text, setText] = useState(sentences.join("\n"));
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await api("/plan/snippets", { method: "PUT", body: { snippets: text.split("\n") } });
      toast.show("Saved.");
      onSaved();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
      setSaving(false);
    }
  }

  return (
    <Dialog
      title="My saved sentences"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button onClick={save} disabled={saving}>
            Save
          </button>
        </>
      }
    >
      <Field
        label="One sentence per line"
        hint="You can add any of these under a line of a plan with one click. Changing one later does not change what is already planned."
      >
        <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
    </Dialog>
  );
}
