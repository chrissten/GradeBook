import { useMemo, useState } from "react";
import { api } from "../api/client";
import {
  DAY_LABEL,
  KIND_HINT,
  KIND_LABEL,
  SCHOOL_WEEKDAYS,
  WEEKDAY_NAMES,
  formatDay,
  formatRange,
  monthBounds,
  monthTitle,
  today,
  weekdayList,
} from "../api/calendar";
import type { CalendarDay, CalendarEntry, CalendarEntryKind, CalendarYear } from "../api/types";
import { useAccess } from "../auth/roles";
import { Dialog, Empty, Field, Spinner, errorMessage, useAsync, useToast } from "../components/common";

/// The school calendar: which days are on campus, which are done at home, and when the
/// school is closed. It reads like the printed one — the same four colours — and is
/// what lesson plans and homework due dates are laid against.
///
/// Everyone signed in can read it; an administrator edits the year and its closures and
/// teacher training days.
export function Calendar() {
  const access = useAccess();
  const toast = useToast();
  const [yearId, setYearId] = useState<string | null>(null);
  const [editingYear, setEditingYear] = useState<"new" | "edit" | null>(null);
  const [editingEntry, setEditingEntry] = useState<CalendarEntry | "new" | null>(null);
  const [busy, setBusy] = useState(false);

  const years = useAsync(() => api<{ years: CalendarYear[] }>("/calendar/years"), []);

  const allYears = years.data?.years ?? [];
  // The year being shown: the one picked, else the one that is under way today, else
  // the newest.
  const year =
    allYears.find((y) => y.id === yearId) ??
    allYears.find((y) => y.firstDay <= today() && today() <= y.lastDay) ??
    allYears[0] ??
    null;

  // Whole months, so the grid starts on the 1st even when the year starts mid-month,
  // and an event just outside the year (an orientation the week before) still shows.
  const range = useMemo(() => {
    if (!year) return null;
    const starts = [year.firstDay, ...year.entries.map((e) => e.startDate)].sort();
    const ends = [year.lastDay, ...year.entries.map((e) => e.endDate)].sort();
    return { from: monthBounds(starts[0]!).first, to: monthBounds(ends[ends.length - 1]!).last };
  }, [year]);

  const days = useAsync(
    () =>
      year && range
        ? api<{ days: CalendarDay[] }>(
            `/calendar/years/${year.id}/days?from=${range.from}&to=${range.to}`,
          )
        : Promise.resolve(null),
    // `years.data` changes identity on every reload, which is what refetches the days
    // after an edit.
    [years.data, year?.id],
  );

  // Quiet re-reads, so an edit does not swap the page for a spinner and throw the
  // administrator back to the top of a long screen.
  const reloadAll = () => years.refresh();

  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await action();
      toast.show(done);
      reloadAll();
      return true;
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (years.loading) return <Spinner />;
  if (years.error) return <div className="notice error">{years.error}</div>;

  if (!year) {
    return (
      <div className="stack">
        <div className="pagehead">
          <div>
            <div className="crumb">Calendar</div>
            <h1>School calendar</h1>
          </div>
        </div>
        <Empty title="No school year yet">
          {access.isAdmin
            ? "Set up the year to show which days are on campus, which are at home, and when the school is closed."
            : "The school has not published its calendar yet."}
        </Empty>
        {access.isAdmin && (
          <div className="row wrap">
            <button
              disabled={busy}
              onClick={() =>
                run(
                  () => api("/calendar/years", { method: "POST", body: { template: "dia-2026-27" } }),
                  "The 2026–27 calendar is in.",
                )
              }
            >
              Start from the printed 2026–27 calendar
            </button>
            <button className="secondary" onClick={() => setEditingYear("new")}>
              Set up a year by hand
            </button>
          </div>
        )}
        {editingYear && (
          <YearDialog
            year={null}
            onClose={() => setEditingYear(null)}
            onSaved={() => {
              setEditingYear(null);
              reloadAll();
            }}
          />
        )}
      </div>
    );
  }

  const entries = [...year.entries].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const months = groupByMonth(days.data?.days ?? []);

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">Calendar</div>
          <h1>{year.name}</h1>
          <div className="small muted">
            Classes meet on campus {weekdayList(year.campusWeekdays)}; the other weekdays are
            homeschool days.
          </div>
        </div>
        <div className="row wrap">
          {allYears.length > 1 && (
            <select
              style={{ width: "auto" }}
              value={year.id}
              onChange={(e) => setYearId(e.target.value)}
              aria-label="School year"
            >
              {allYears.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                </option>
              ))}
            </select>
          )}
          {access.isAdmin && (
            <>
              <button className="secondary" onClick={() => setEditingYear("edit")}>
                Year settings
              </button>
              <button onClick={() => setEditingEntry("new")}>Add closure or training day</button>
            </>
          )}
        </div>
      </div>

      <div className="card">
        <div className="cal-facts">
          <Fact label="First day" value={formatDay(year.firstDay, true)} />
          <Fact label="Last day" value={formatDay(year.lastDay, true)} />
          <Fact label="Days on campus" value={String(year.summary.campusDays)} />
          <Fact label="Homeschool days" value={String(year.summary.homeschoolDays)} />
          <Fact label="School weeks" value={String(year.summary.weeks)} />
        </div>
      </div>

      <div className="cal-key" aria-label="Key">
        {(["CAMPUS", "HOMESCHOOL", "CLOSED", "SPECIAL_EVENT"] as const).map((type) => (
          <span key={type} className="row" style={{ gap: 6 }}>
            <span className={`cal-swatch ${cellClass(type)}`} />
            {DAY_LABEL[type]}
          </span>
        ))}
      </div>

      {days.error && <div className="notice error">{days.error}</div>}
      {days.loading && !days.data ? (
        <Spinner />
      ) : (
        <div className="cal-months">
          {months.map(({ month, cells }) => (
            <MonthGrid key={month} month={month} cells={cells} />
          ))}
        </div>
      )}

      <div className="card">
        <h2>Closures and teacher training days</h2>
        {entries.length === 0 ? (
          <div className="small muted">Nothing entered: every weekday follows the weekly pattern.</div>
        ) : (
          <table className="list">
            <thead>
              <tr>
                <th>Dates</th>
                <th>What</th>
                <th>Kind</th>
                {access.isAdmin && <th />}
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <td style={{ whiteSpace: "nowrap" }}>{formatRange(entry.startDate, entry.endDate)}</td>
                  <td>
                    {entry.name}
                    {entry.note && <div className="small muted">{entry.note}</div>}
                  </td>
                  <td>
                    <span className={`chip cal-chip ${cellClass(entryType(entry.kind))}`}>
                      {KIND_LABEL[entry.kind]}
                    </span>
                  </td>
                  {access.isAdmin && (
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <button className="ghost small" onClick={() => setEditingEntry(entry)}>
                        Edit
                      </button>
                      <button
                        className="ghost small"
                        disabled={busy}
                        onClick={() => {
                          if (!window.confirm(`Remove “${entry.name}” from the calendar?`)) return;
                          run(
                            () => api(`/calendar/entries/${entry.id}`, { method: "DELETE" }),
                            "Removed.",
                          );
                        }}
                      >
                        Remove
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {editingYear && (
        <YearDialog
          year={editingYear === "edit" ? year : null}
          onClose={() => setEditingYear(null)}
          onSaved={() => {
            setEditingYear(null);
            reloadAll();
          }}
          onDeleted={() => {
            setEditingYear(null);
            setYearId(null);
            reloadAll();
          }}
        />
      )}
      {editingEntry && (
        <EntryDialog
          yearId={year.id}
          entry={editingEntry === "new" ? null : editingEntry}
          onClose={() => setEditingEntry(null)}
          onSaved={() => {
            setEditingEntry(null);
            reloadAll();
          }}
        />
      )}
    </div>
  );
}

/* --- The grid -------------------------------------------------------------- */

const entryType = (kind: CalendarEntryKind): CalendarDay["type"] => kind;

function cellClass(type: CalendarDay["type"]) {
  switch (type) {
    case "CAMPUS":
      return "cal-campus";
    case "HOMESCHOOL":
      return "cal-home";
    case "CLOSED":
      return "cal-closed";
    case "SPECIAL_EVENT":
      return "cal-event";
    default:
      return "cal-none";
  }
}

function groupByMonth(days: CalendarDay[]) {
  const months = new Map<string, CalendarDay[]>();
  for (const day of days) {
    const key = day.date.slice(0, 7);
    months.set(key, [...(months.get(key) ?? []), day]);
  }
  return [...months].map(([month, list]) => {
    // Sunday-first rows of seven, padded at both ends, as on the printed calendar.
    const cells: (CalendarDay | null)[] = [...Array<null>(list[0]!.weekday).fill(null), ...list];
    while (cells.length % 7 !== 0) cells.push(null);
    return { month, cells };
  });
}

function MonthGrid({ month, cells }: { month: string; cells: (CalendarDay | null)[] }) {
  const rows = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  const todayText = today();

  return (
    <div className="cal-month">
      <h3>{monthTitle(month)}</h3>
      <table className="cal">
        <thead>
          <tr>
            <th className="wk">Wk</th>
            {["S", "M", "T", "W", "T", "F", "S"].map((letter, i) => (
              <th key={i} title={WEEKDAY_NAMES[i]}>
                {letter}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              <td className="wk">{row.find((d) => d?.week)?.week ?? ""}</td>
              {row.map((day, j) =>
                day ? (
                  <td
                    key={j}
                    className={`${cellClass(day.type)} ${day.date === todayText ? "cal-today" : ""}`}
                    title={`${formatDay(day.date, true)}: ${day.name ?? DAY_LABEL[day.type]}`}
                  >
                    {Number(day.date.slice(8))}
                  </td>
                ) : (
                  <td key={j} className="cal-blank" />
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="small muted">{label}</div>
      <strong>{value}</strong>
    </div>
  );
}

/* --- Dialogs --------------------------------------------------------------- */

function EntryDialog({
  yearId,
  entry,
  onClose,
  onSaved,
}: {
  yearId: string;
  entry: CalendarEntry | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [kind, setKind] = useState<CalendarEntryKind>(entry?.kind ?? "CLOSED");
  const [name, setName] = useState(entry?.name ?? "");
  const [startDate, setStartDate] = useState(entry?.startDate ?? "");
  const [endDate, setEndDate] = useState(entry && entry.endDate !== entry.startDate ? entry.endDate : "");
  const [note, setNote] = useState(entry?.note ?? "");
  const [saving, setSaving] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const body = {
        kind,
        name: name.trim(),
        note: note.trim() || null,
        startDate,
        endDate: endDate || startDate,
      };
      if (entry) await api(`/calendar/entries/${entry.id}`, { method: "PATCH", body });
      else await api(`/calendar/years/${yearId}/entries`, { method: "POST", body });
      toast.show(entry ? "Saved." : "Added to the calendar.");
      onSaved();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      title={entry ? "Edit calendar entry" : "Add to the calendar"}
      onClose={onClose}
      footer={
        <>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="entry-form" disabled={saving || !name.trim() || !startDate}>
            {entry ? "Save" : "Add"}
          </button>
        </>
      }
    >
      <form id="entry-form" onSubmit={save}>
        <Field label="Kind" hint={KIND_HINT[kind]}>
          <select value={kind} onChange={(e) => setKind(e.target.value as CalendarEntryKind)}>
            {(Object.keys(KIND_LABEL) as CalendarEntryKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Name">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Thanksgiving Break"
            autoFocus
          />
        </Field>
        <div className="fields">
          <Field label="First day">
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="Last day" hint="Leave blank for a single day.">
            <input type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} />
          </Field>
        </div>
        <Field label="Note (optional)">
          <input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}

function YearDialog({
  year,
  onClose,
  onSaved,
  onDeleted,
}: {
  year: CalendarYear | null;
  onClose: () => void;
  onSaved: () => void;
  onDeleted?: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(year?.name ?? "");
  const [firstDay, setFirstDay] = useState(year?.firstDay ?? "");
  const [lastDay, setLastDay] = useState(year?.lastDay ?? "");
  const [weekdays, setWeekdays] = useState<number[]>(year?.campusWeekdays ?? [2, 4]);
  const [saving, setSaving] = useState(false);

  const toggle = (d: number) =>
    setWeekdays((w) => (w.includes(d) ? w.filter((x) => x !== d) : [...w, d].sort((a, b) => a - b)));

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const body = { name: name.trim(), firstDay, lastDay, campusWeekdays: weekdays };
      if (year) await api(`/calendar/years/${year.id}`, { method: "PATCH", body });
      else await api("/calendar/years", { method: "POST", body });
      toast.show(year ? "Saved." : "School year created.");
      onSaved();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!year) return;
    const count = year.entries.length;
    if (
      !window.confirm(
        `Delete ${year.name}${count ? ` and its ${count} closures and events` : ""}? This cannot be undone.`,
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      await api(`/calendar/years/${year.id}`, { method: "DELETE" });
      toast.show("School year deleted.");
      onDeleted?.();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
      setSaving(false);
    }
  }

  return (
    <Dialog
      title={year ? "Year settings" : "New school year"}
      onClose={onClose}
      footer={
        <>
          {year && (
            <button
              type="button"
              className="danger"
              style={{ marginRight: "auto" }}
              disabled={saving}
              onClick={remove}
            >
              Delete year
            </button>
          )}
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            form="year-form"
            disabled={saving || !name.trim() || !firstDay || !lastDay || weekdays.length === 0}
          >
            {year ? "Save" : "Create"}
          </button>
        </>
      }
    >
      <form id="year-form" onSubmit={save}>
        <Field label="Name">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="2026-2027" autoFocus />
        </Field>
        <div className="fields">
          <Field label="First day of classes">
            <input type="date" value={firstDay} onChange={(e) => setFirstDay(e.target.value)} />
          </Field>
          <Field label="Last day">
            <input type="date" value={lastDay} min={firstDay} onChange={(e) => setLastDay(e.target.value)} />
          </Field>
        </div>
        <Field
          label="On campus"
          hint="Every class meets on these days. Every other weekday in the year is a homeschool day."
        >
          <div className="row wrap" style={{ gap: 14 }}>
            {SCHOOL_WEEKDAYS.map((d) => (
              <label className="row small" key={d} style={{ gap: 6, margin: 0 }}>
                <input
                  type="checkbox"
                  style={{ width: "auto" }}
                  checked={weekdays.includes(d)}
                  onChange={() => toggle(d)}
                />
                {WEEKDAY_NAMES[d]}
              </label>
            ))}
          </div>
        </Field>
      </form>
    </Dialog>
  );
}
