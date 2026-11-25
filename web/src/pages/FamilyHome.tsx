import { Link } from "react-router-dom";
import { api, download } from "../api/client";
import type { FamilyClass, FamilyStudent } from "../api/types";
import { useAccess } from "../auth/roles";
import { Empty, Spinner, percent, useAsync } from "../components/common";
import { PlanNotices } from "../components/PlanNotices";

/// The family side, which two of the four layers share: a parent sees their
/// children, a student sees themselves. Both see only classes whose teacher has
/// published, and neither ever sees another child's marks — the API narrows the
/// list before it leaves the server, and a student login resolves to exactly one
/// student record.
export function FamilyHome() {
  const access = useAccess();
  const { data, loading, error } = useAsync(
    () => api<{ students: FamilyStudent[] }>("/family/students"),
    [],
  );

  if (loading) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;

  const students = data?.students ?? [];

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">{access.isStudent ? "Student view" : "Parents view"}</div>
          <h1>
            {access.isStudent
              ? "Your classes"
              : access.isStaff
                ? "Your own children"
                : "For your child"}
          </h1>
        </div>
        <div className="row wrap">
          <Link className="btn secondary" to="/family/todo">
            To do
          </Link>
          <Link className="btn secondary" to="/family/plan">
            Lesson plans
          </Link>
        </div>
      </div>

      <PlanNotices />

      {students.length === 0 && (
        <div className="card">
          <Empty title="Nothing to show yet">
            {access.isStudent
              ? "Either you are not enrolled in a class yet, or no teacher has published grades for this term. The school office can check."
              : "Either no student is linked to this account, or no teacher has published grades for this term. The school office can check the link."}
          </Empty>
        </div>
      )}

      {students.map(({ student, classes }) => (
        <div className="card" key={student.id}>
          {/* A student already knows whose grades these are; a parent may have
              more than one child, so the name has to lead. */}
          {!access.isStudent && (
            <h2>
              {student.preferredName ?? student.firstName} {student.lastName}
            </h2>
          )}
          {access.isStudent && <h2>This term</h2>}
          <div className="row" style={{ marginBottom: 10 }}>
            <button
              className="secondary"
              onClick={() =>
                download(
                  `/reports/students/${student.id}/transcript.xlsx`,
                  `${student.displayName}.xlsx`,
                )
              }
            >
              Download {access.isStudent ? "your" : "their"} grade report
            </button>
          </div>
          {classes.length === 0 ? (
            <div className="small muted">No published grades this term.</div>
          ) : (
            <ClassTable studentId={student.id} classes={classes} />
          )}
        </div>
      ))}
    </div>
  );
}

function ClassTable({ studentId, classes }: { studentId: string; classes: FamilyClass[] }) {
  return (
    <table className="list">
      <thead>
        <tr>
          <th>Class</th>
          <th>Teacher</th>
          <th className="num">Grade</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {classes.map((entry) => (
          <tr key={entry.gradebookId}>
            <td>
              <Link to={`/students/${studentId}/gradebooks/${entry.gradebookId}`}>
                {entry.className ?? entry.gradebookName}
              </Link>
              {entry.termName && <div className="small muted">{entry.termName}</div>}
            </td>
            <td className="muted">{entry.teacherNames.join(", ") || "—"}</td>
            <td className="num">
              <div className="gradecell">
                <span
                  className={`pct ${
                    entry.grade.percent !== null && entry.grade.percent > 100 ? "over100" : ""
                  }`}
                >
                  {percent(entry.grade.percent)}
                </span>
                <span className="letter">{entry.grade.letter ?? ""}</span>
              </div>
            </td>
            <td className="num">
              {entry.grade.missing > 0 && (
                <span className="chip missing">{entry.grade.missing} missing</span>
              )}{" "}
              {entry.grade.pending > 0 && (
                <span className="chip pending">{entry.grade.pending} pending</span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
