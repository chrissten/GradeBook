import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { formatDay, today } from "../api/calendar";
import { KINDS, addDays, countText } from "../api/plans";
import type { FamilyTodoResponse, PlanItemKind, TodoItem } from "../api/types";
import { useAccess } from "../auth/roles";
import { Empty, Spinner, useAsync } from "../components/common";
import { PlanNotices } from "../components/PlanNotices";

/// What each child has to do, across all their classes, in the order the days come: the lesson
/// plans turned into a list. A parent sees every child they have (one list each); a student sees
/// only their own. The API does the narrowing, so a sibling is not a name on a student's page.
///
/// Homework is listed on the day it is checked or handed in, with the day it was set, because that
/// is when it is due. Only published plans count: a teacher's draft is not on anyone's list.

const WINDOWS = [
  { days: 7, label: "Next 7 days" },
  { days: 14, label: "Next 2 weeks" },
  { days: 30, label: "Next month" },
];

/// How each kind of item reads in the list.
const LABEL: Partial<Record<PlanItemKind, string>> = {
  CHECK: "Checked in class",
  DUE: "Hand in",
  TEST: "Test",
  WORK: "Assigned",
};
const label = (kind: PlanItemKind) => LABEL[kind] ?? KINDS[kind].label;

export function FamilyTodo() {
  const access = useAccess();
  const [span, setSpan] = useState(14);
  const from = today();
  const to = addDays(from, span - 1);

  const todo = useAsync(() => api<FamilyTodoResponse>(`/family/todo?from=${from}&to=${to}`), [from, to]);

  if (todo.loading && !todo.data) return <Spinner />;
  if (todo.error) return <div className="notice error">{todo.error}</div>;
  const children = todo.data?.children ?? [];

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">{access.isStudent ? "Student view" : "Parents view"}</div>
          <h1>To do</h1>
          <div className="small muted">
            {formatDay(from)} – {formatDay(to)}
          </div>
        </div>
        <div className="row wrap">
          <select
            aria-label="How far ahead"
            value={span}
            onChange={(e) => setSpan(Number(e.target.value))}
            style={{ width: "auto" }}
          >
            {WINDOWS.map((w) => (
              <option key={w.days} value={w.days}>
                {w.label}
              </option>
            ))}
          </select>
          <Link className="btn secondary" to="/family/plan">
            Lesson plans
          </Link>
        </div>
      </div>

      <PlanNotices />

      {children.length === 0 && (
        <div className="card">
          <Empty title="Nothing to show yet">
            {access.isStudent
              ? "You are not enrolled in a class yet. The school office can check."
              : "No student is linked to this account. The school office can check the link."}
          </Empty>
        </div>
      )}

      {children.map(({ student, items }) => (
        <section key={student.id} className="stack" aria-label={student.displayName}>
          {/* A student knows whose list it is; a parent may have several children. */}
          {!access.isStudent && <h2 style={{ margin: "4px 0 0" }}>{student.preferredName ?? student.firstName} {student.lastName}</h2>}
          <ChildList items={items} />
        </section>
      ))}

      <div className="small muted">Lists come from the lesson plans a teacher has published.</div>
    </div>
  );
}

function ChildList({ items }: { items: TodoItem[] }) {
  if (items.length === 0) {
    return (
      <div className="card">
        <Empty title="Nothing due">Nothing is planned in this time, or the plans have not been published yet.</Empty>
      </div>
    );
  }

  const dates = [...new Set(items.map((i) => i.date))];
  const now = today();
  const tomorrow = addDays(now, 1);
  return (
    <div className="plan-days">
      {dates.map((date) => (
        <div key={date} className="card plan-day">
          <div className="row" style={{ gap: 10 }}>
            <h3 style={{ margin: 0 }}>{formatDay(date, true).replace(/, \d{4}$/, "")}</h3>
            {date === now && <span className="chip">Today</span>}
            {date === tomorrow && <span className="chip">Tomorrow</span>}
          </div>
          <ul className="plan-lines">
            {items
              .filter((i) => i.date === date)
              .map((item, index) => (
                <Row key={`${item.classId}${item.kind}${item.title}${index}`} item={item} />
              ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function Row({ item }: { item: TodoItem }) {
  const size = countText(item.count);
  return (
    <li>
      <div>
        <strong>{label(item.kind)}:</strong> {item.title}
        {item.detail && !size && <span className="muted"> — {item.detail}</span>}
        {size && <span className="chip plan-count" title={item.detail ?? undefined}>{size}</span>}
        {item.draft && (
          <span className="chip pending" style={{ marginLeft: 8 }} title="You can see this because you teach the class">
            Draft — families cannot see this yet
          </span>
        )}
      </div>
      <div className="small muted plan-note">
        {item.className}
        {item.assignedOn && item.assignedOn !== item.date ? ` · set ${formatDay(item.assignedOn)}` : ""}
      </div>
    </li>
  );
}
