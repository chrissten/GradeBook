import { Link, useParams } from "react-router-dom";
import { api } from "../api/client";
import type { Grade, Student } from "../api/types";
import { useAccess } from "../auth/roles";
import { Spinner, percent, useAsync } from "../components/common";
import { ResourcesCard } from "../components/Resources";
import { dayOnly } from "../api/calendar";

interface FamilyDetail {
  student: Student;
  gradebookName: string;
  className: string | null;
  classId: string | null;
  grade: Grade;
  assignments: {
    id: string;
    name: string;
    categoryId: string | null;
    pointsPossible: number;
    isExtraCredit: boolean;
    dueOn: string | null;
    points: number | null;
    /// Handed in late: the school's late penalty comes off these points in the grade.
    isLate: boolean;
    code: string | null;
    comment: string | null;
    isPending: boolean;
  }[];
}

export function FamilyClassDetail() {
  const access = useAccess();
  const { studentId, gradebookId } = useParams();
  const { data, loading, error } = useAsync(
    () => api<FamilyDetail>(`/family/students/${studentId}/gradebooks/${gradebookId}`),
    [studentId, gradebookId],
  );

  if (loading) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;
  if (!data) return null;

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">
            <Link to={access.isStaff ? "/children" : "/"}>
              {access.isStudent ? "Your classes" : access.isStaff ? "Your own children" : "For your child"}
            </Link>
            {!access.isStudent && ` · ${data.student.preferredName ?? data.student.firstName}`}
          </div>
          <h1>{data.className ?? data.gradebookName}</h1>
        </div>
        <div className="gradecell" style={{ fontSize: "1.3rem" }}>
          <span className={`pct ${data.grade.percent !== null && data.grade.percent > 100 ? "over100" : ""}`}>
            {percent(data.grade.percent)}
          </span>
          <span className="letter">{data.grade.letter ?? ""}</span>
        </div>
      </div>

      <div className="card">
        <h2>How it adds up</h2>
        <table className="list">
          <thead>
            <tr>
              <th>Category</th>
              <th className="num">Weight</th>
              <th className="num">Earned</th>
              <th className="num">Possible</th>
              <th className="num">Percent</th>
            </tr>
          </thead>
          <tbody>
            {data.grade.categories.map((category) => (
              <tr key={category.categoryId}>
                <td>{category.name}</td>
                <td className="num">{category.weight}%</td>
                <td className="num">{category.earned}</td>
                <td className="num">{category.possible}</td>
                <td className="num">{percent(category.percent)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="small muted" style={{ marginTop: 10 }}>
          A category with nothing marked in it yet is left out, and the others are scaled up — so an
          early grade is an honest reading of the work done so far.
        </p>
      </div>

      <div className="card">
        <h2>Assignments</h2>
        <table className="list">
          <thead>
            <tr>
              <th>Assignment</th>
              <th>Due</th>
              <th className="num">Mark</th>
              <th>Note</th>
            </tr>
          </thead>
          <tbody>
            {data.assignments.map((assignment) => (
              <tr key={assignment.id}>
                <td>
                  {assignment.name}
                  {assignment.isExtraCredit && <span className="chip"> extra credit</span>}
                </td>
                <td className="muted">
                  {assignment.dueOn ? dayOnly(assignment.dueOn) : "—"}
                </td>
                <td className="num">
                  {assignment.points !== null ? (
                    <span className={assignment.points > assignment.pointsPossible ? "over100" : ""}>
                      {assignment.points} / {assignment.pointsPossible}
                      {assignment.isLate && (
                        <span className="chip" style={{ marginLeft: 6 }} title="Handed in late: the late penalty comes off in the grade">
                          late
                        </span>
                      )}
                    </span>
                  ) : assignment.code ? (
                    <span className="chip">{assignment.code}</span>
                  ) : assignment.isPending ? (
                    // The teacher has the work; it is not a gap in the record.
                    <span className="chip pending">handed in</span>
                  ) : (
                    <span className="muted">not marked</span>
                  )}
                </td>
                <td className="muted small">
                  {assignment.comment ??
                    (assignment.isPending && assignment.points === null && !assignment.code
                      ? "Handed in — your teacher has not marked it yet."
                      : "")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {data.classId && <ResourcesCard classId={data.classId} />}
    </div>
  );
}
