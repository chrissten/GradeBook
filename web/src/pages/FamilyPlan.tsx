import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { formatDay, formatRange, today } from "../api/calendar";
import { KINDS, addDays, countText, isWorkKind, itemTitle, weekStart } from "../api/plans";
import type { FamilyPlanClass, FamilyPlanResponse, PlanItem, Student } from "../api/types";
import { useAccess } from "../auth/roles";
import { Empty, Spinner, useAsync } from "../components/common";
import { isLessonDay, typeChip } from "../components/DayTypeChip";
import { PlanNotices } from "../components/PlanNotices";

/// What each of a child's classes is doing, a week at a time: the lesson plan, day by day, with
/// the work to do at home and what is checked or handed in on campus.
///
/// A parent sees their own children and a student only themselves; the API narrows the list
/// before it leaves the server, so a sibling is not a name on this page. Only the weeks a teacher
/// has published carry anything: a draft week shows the calendar and "not published yet". The one
/// exception is a class the person also teaches (a teacher who is a parent here too), where the
/// whole plan is shown and a draft is marked as one.
export function FamilyPlan() {
  const access = useAccess();
  // `?date=2026-12-07` opens the week that day is in, so a link can land on exactly what it means.
  const [params] = useSearchParams();
  const wanted = params.get("date");
  const [start, setStart] = useState(() => weekStart(wanted && /^\d{4}-\d{2}-\d{2}$/.test(wanted) ? wanted : today()));
  const [picked, setPicked] = useState<string | null>(null);

  const children = useAsync(() => api<{ students: Student[] }>("/family/children"), []);
  const students = children.data?.students ?? [];
  const studentId = picked && students.some((s) => s.id === picked) ? picked : (students[0]?.id ?? null);

  const plan = useAsync(
    () =>
      studentId
        ? api<FamilyPlanResponse>(`/family/students/${studentId}/plan?from=${start}&to=${addDays(start, 6)}`)
        : Promise.resolve(null),
    [studentId, start],
  );

  if (children.loading) return <Spinner />;
  if (children.error) return <div className="notice error">{children.error}</div>;

  const classes = plan.data?.classes ?? [];
  const dates = [1, 2, 3, 4, 5].map((offset) => addDays(start, offset));
  const calendar = classes[0]?.days ?? [];
  const week = calendar.find((d) => d.week)?.week ?? null;
  const name = (s: Student) => `${s.preferredName ?? s.firstName} ${s.lastName}`;

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">{access.isStudent ? "Student view" : "Parents view"}</div>
          <h1>Lesson plans</h1>
          <div className="small muted">
            {week ? `Week ${week} · ` : ""}
            {formatRange(addDays(start, 1), addDays(start, 5))}
          </div>
        </div>
        <div className="row wrap">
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
        </div>
      </div>

      <PlanNotices />

      {students.length > 1 && (
        <div className="row wrap" role="group" aria-label="Which child">
          {students.map((s) => (
            <button
              key={s.id}
              className={s.id === studentId ? "" : "secondary"}
              aria-pressed={s.id === studentId}
              onClick={() => setPicked(s.id)}
            >
              {name(s)}
            </button>
          ))}
        </div>
      )}

      {students.length === 0 && (
        <div className="card">
          <Empty title="Nothing to show yet">
            {access.isStudent
              ? "You are not enrolled in a class yet. The school office can check."
              : "No student is linked to this account. The school office can check the link."}
          </Empty>
        </div>
      )}

      {plan.error && <div className="notice error">{plan.error}</div>}
      {plan.loading && !plan.data && <Spinner />}

      {studentId && plan.data && classes.length === 0 && (
        <div className="card">
          <Empty title="No classes yet">
            {access.isStudent ? "You are" : `${name(plan.data.student)} is`} not in a class yet.
          </Empty>
        </div>
      )}

      {classes.length > 0 && (
        <div className="plan-days">
          {dates.map((date) => (
            <DayCard key={date} date={date} classes={classes} />
          ))}
        </div>
      )}

      <div className="small muted">
        Plans appear here once a teacher publishes them. <Link to="/family/todo">What to do, by day</Link> ·{" "}
        <Link to="/">Back to {access.isStudent ? "your classes" : "grades"}</Link>
      </div>
    </div>
  );
}

function DayCard({ date, classes }: { date: string; classes: FamilyPlanClass[] }) {
  // Every class shares the school's calendar, so any of them says what kind of day it is.
  const info = classes[0]!.days.find((d) => d.date === date);
  if (!info) return null;
  const lesson = isLessonDay(info);

  const blocks = classes.map((cls) => {
    const day = cls.days.find((d) => d.date === date);
    if (!day || !lesson) return null;
    const hidden = !day.published && !cls.canSeeDrafts;
    if (hidden) return null;
    if (day.items.length === 0 && !day.noClass) return null;
    return (
      <div key={cls.classId} className="plan-class">
        <strong>{cls.className}</strong>
        {!day.published && (
          <span className="chip pending" title="You can see this because you teach the class" style={{ marginLeft: 8 }}>
            Draft — families cannot see this yet
          </span>
        )}
        {day.noClass && <div className="notice warn" style={{ marginTop: 6 }}>No class: {day.noClass}</div>}
        {day.items.length > 0 && (
          <ul className="plan-lines">
            {day.items.map((item) => (
              <Line key={item.id} item={item} />
            ))}
          </ul>
        )}
      </div>
    );
  });
  const anything = blocks.some(Boolean);
  // Classes whose plan for this day is still a draft are named once, together, not one line each.
  const unpublished = lesson
    ? classes.filter((cls) => {
        const day = cls.days.find((d) => d.date === date);
        return !!day && !day.published && !cls.canSeeDrafts;
      })
    : [];

  return (
    <div className="card plan-day">
      <div className="row" style={{ gap: 10 }}>
        <h3 style={{ margin: 0 }}>{formatDay(date, true).replace(/, \d{4}$/, "")}</h3>
        {typeChip(info)}
      </div>
      {blocks}
      {lesson && !anything && unpublished.length === classes.length && (
        <div className="small muted" style={{ marginTop: 8 }}>
          Nothing published for this day yet.
        </div>
      )}
      {unpublished.length > 0 && unpublished.length < classes.length && (
        <div className="small muted" style={{ marginTop: 10 }}>
          Not published yet: {unpublished.map((c) => c.className).join(", ")}
        </div>
      )}
    </div>
  );
}

/// One line as a family reads it: what it is, what it is about, and how big it is. No editing, no
/// problem-list warnings (those are for the teacher).
function Line({ item }: { item: PlanItem }) {
  const size = countText(item.count);
  return (
    <li>
      <div>
        <strong>{KINDS[item.kind].label}:</strong> {itemTitle(item)}
        {item.kind === "WORK" && item.scope && <span className="muted"> — {item.scope}</span>}
        {item.kind !== "WORK" && isWorkKind(item.kind) && item.scope && !size && (
          <span className="muted"> — {item.scope}</span>
        )}
        {size && (
          <span className="chip plan-count" title={item.shown ?? undefined}>
            {size}
          </span>
        )}
      </div>
      {item.notes.map((note, i) => (
        <div key={i} className="small muted plan-note">
          {note}
        </div>
      ))}
    </li>
  );
}
