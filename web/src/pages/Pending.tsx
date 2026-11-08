import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import type { GradeCode, PendingAssignment, PendingItem } from "../api/types";
import { Empty, Spinner, errorMessage, useAsync, useToast } from "../components/common";

/// The follow-up queue, in two halves. A whole assignment sits here when the work
/// has been handed in and not marked yet — that one is entirely the teacher's to
/// clear. A single mark sits here when one student's work is outstanding. Both
/// stay out of every average, and both are what the digest email lists.
export function Pending() {
  const toast = useToast();
  const [minDays, setMinDays] = useState(0);

  const { data, loading, error, reload } = useAsync(async () => {
    const [pending, codes] = await Promise.all([
      api<{ items: PendingItem[]; assignments: PendingAssignment[]; total: number }>(
        `/pending?minDays=${minDays}`,
      ),
      api<{ codes: GradeCode[] }>("/codes"),
    ]);
    return { ...pending, codes: codes.codes };
  }, [minDays]);

  async function resolve(item: PendingItem, value: { points: number | null; codeId: string | null }) {
    try {
      await api("/scores", {
        method: "PUT",
        body: { assignmentId: item.assignmentId, studentId: item.studentId, ...value },
      });
      toast.show(`Resolved for ${item.studentName}.`);
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function stopWaiting(assignment: PendingAssignment) {
    try {
      await api(`/assignments/${assignment.assignmentId}`, {
        method: "PATCH",
        body: { isPending: false },
      });
      toast.show("Out of the queue.");
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  if (loading) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;

  const items = data?.items ?? [];
  const assignments = data?.assignments ?? [];
  const total = items.length + assignments.length;
  const missingCode = data?.codes.find((c) => c.code === "MWP");

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">Pending</div>
          <h1>
            {total} {total === 1 ? "thing is" : "things are"} waiting
          </h1>
          <div className="small muted">
            Across every class you teach. You get a digest of this list by email — the timing is in{" "}
            <Link to="/settings">Settings</Link>.
          </div>
        </div>
        <div className="row">
          <label style={{ margin: 0 }}>Older than</label>
          <select
            style={{ width: 150 }}
            value={minDays}
            onChange={(e) => setMinDays(Number(e.target.value))}
          >
            <option value={0}>Any age</option>
            <option value={3}>3 days</option>
            <option value={7}>A week</option>
            <option value={14}>Two weeks</option>
          </select>
        </div>
      </div>

      {total === 0 && (
        <div className="card">
          <Empty title="Nothing pending">
            Nothing is sitting unmarked, and every mark in your classes is either graded or
            deliberately excused.
          </Empty>
        </div>
      )}

      {assignments.length > 0 && (
        <div className="card">
          <h2>Handed in, not marked · {assignments.length}</h2>
          <p className="small muted">
            The work is in and waiting on you. Each one leaves this list by itself once every
            student in the class has a mark on it.
          </p>
          <table className="list">
            <thead>
              <tr>
                <th>Assignment</th>
                <th>Class</th>
                <th className="num">Marked</th>
                <th className="num">Waiting</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {assignments.map((assignment) => (
                <tr key={assignment.assignmentId}>
                  <td>
                    <Link to={`/gradebooks/${assignment.gradebookId}`}>
                      {assignment.assignmentName}
                    </Link>
                    {assignment.dueOn && (
                      <div className="small muted">
                        due {new Date(assignment.dueOn).toLocaleDateString()}
                      </div>
                    )}
                  </td>
                  <td className="muted">{assignment.className ?? assignment.gradebookName}</td>
                  <td className="num muted">
                    {assignment.marked} / {assignment.roster}
                  </td>
                  <td className="num">
                    <span className={`chip ${assignment.daysPending >= 7 ? "missing" : "pending"}`}>
                      {assignment.daysPending}d
                    </span>
                  </td>
                  <td className="num">
                    <div className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
                      <Link className="small" to={`/gradebooks/${assignment.gradebookId}`}>
                        Mark it
                      </Link>
                      <button className="ghost small" onClick={() => stopWaiting(assignment)}>
                        Not waiting
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {items.length > 0 && (
        <div className="card">
          <h2>Pending marks · {items.length}</h2>
          <p className="small muted">
            One student's work at a time — recorded as pending rather than scored zero, so it stays
            out of the average until it arrives.
          </p>
          <table className="list">
            <thead>
              <tr>
                <th>Student</th>
                <th>Assignment</th>
                <th>Class</th>
                <th className="num">Pending</th>
                <th>Resolve</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.scoreId}>
                  <td>{item.studentName}</td>
                  <td>
                    <Link to={`/gradebooks/${item.gradebookId}`}>{item.assignmentName}</Link>
                    {item.dueOn && (
                      <div className="small muted">
                        due {new Date(item.dueOn).toLocaleDateString()}
                      </div>
                    )}
                  </td>
                  <td className="muted">{item.className ?? item.gradebookName}</td>
                  <td className="num">
                    <span className={`chip ${item.daysPending >= 7 ? "missing" : "pending"}`}>
                      {item.daysPending}d
                    </span>
                  </td>
                  <td>
                    <div className="row" style={{ gap: 6 }}>
                      <input
                        style={{ width: 80 }}
                        placeholder="points"
                        inputMode="decimal"
                        onKeyDown={(event) => {
                          if (event.key !== "Enter") return;
                          const value = Number(event.currentTarget.value);
                          if (Number.isNaN(value)) return;
                          resolve(item, { points: value, codeId: null });
                        }}
                      />
                      {missingCode && (
                        <button
                          className="ghost small"
                          onClick={() => resolve(item, { points: null, codeId: missingCode.id })}
                        >
                          Mark missing
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
