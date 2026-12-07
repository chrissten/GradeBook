import { api, download } from "../api/client";
import type { FamilyStudent, SpecialMarksReport, StudentGradebookReport } from "../api/types";
import { useAccess } from "../auth/roles";
import { Empty, Spinner, errorMessage, percent, useAsync, useToast } from "../components/common";
import { dayOnly } from "../api/calendar";

const date = (iso: string | null) =>
  iso ? dayOnly(iso, { month: "short", day: "numeric" }) : "";

/// What a parent or a student can run: the gradebook report for each child
/// (every assignment with its date, grade, code and teacher's remark, the average
/// by the class's weights, and what has no grade entry yet) and the special-marks
/// report. Published gradebooks only, and only their own children.
export function FamilyReports() {
  const access = useAccess();
  const toast = useToast();

  const { data, loading, error } = useAsync(async () => {
    const { students } = await api<{ students: FamilyStudent[] }>("/family/students");
    const [reports, special] = await Promise.all([
      Promise.all(
        students.map((s) => api<StudentGradebookReport>(`/reports/students/${s.student.id}/gradebook`)),
      ),
      api<SpecialMarksReport>("/reports/special-marks?groupBy=student"),
    ]);
    return { reports, special };
  }, []);

  if (loading) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;

  const reports = data?.reports ?? [];
  const specialRows = data?.special.groups ?? [];

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">Reports</div>
          <h1>{access.isStudent ? "Your reports" : "Reports"}</h1>
          <div className="small muted">What the teachers have published.</div>
        </div>
      </div>

      <div className="card">
        <h2>Missing work and make-ups</h2>
        <p className="small muted">
          MWP and MWA (missing work), MUR (make-up required), INC (incomplete) and REDO. These
          stay on the list until the work is handed in or put right.
        </p>
        {data?.special.total === 0 ? (
          <div className="small muted">Nothing outstanding.</div>
        ) : (
          specialRows.map((group) => (
            <div key={group.key} style={{ marginBottom: 12 }}>
              {!access.isStudent && <h3>{group.label}</h3>}
              <table className="list">
                <thead>
                  <tr>
                    <th>Class</th>
                    <th>Assignment</th>
                    <th>Due</th>
                    <th>Code</th>
                    <th>Teacher&rsquo;s remark</th>
                  </tr>
                </thead>
                <tbody>
                  {group.rows.map((r) => (
                    <tr key={r.scoreId}>
                      <td>{r.className}</td>
                      <td>{r.assignmentName}</td>
                      <td>{date(r.dueOn)}</td>
                      <td title={r.codeLabel}>
                        <b>{r.code}</b> <span className="muted small">{r.codeLabel}</span>
                      </td>
                      <td>{r.comment ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))
        )}
      </div>

      {reports.length === 0 && (
        <div className="card">
          <Empty title="Nothing to show yet">No teacher has published grades for this term.</Empty>
        </div>
      )}

      {reports.map((report) => (
        <div className="card" key={report.student.id}>
          <div className="row spread" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>
              {access.isStudent ? "Gradebook report" : report.student.displayName}
            </h2>
            <button
              className="secondary"
              onClick={() =>
                download(
                  `/reports/students/${report.student.id}/gradebook.xlsx`,
                  "gradebook-report.xlsx",
                ).catch((e) => toast.show(errorMessage(e), "bad"))
              }
            >
              Download spreadsheet
            </button>
          </div>

          {report.classes.length === 0 && <div className="small muted">No published grades.</div>}

          {report.classes.map((c) => {
            const row = c.rows[0];
            return (
              <div key={c.gradebookId} style={{ marginBottom: 18 }}>
                <h3>
                  {c.className}{" "}
                  <span className="muted small">
                    {c.termName ? `${c.termName} · ` : ""}
                    average {percent(row.percent)} {row.letter ?? ""}
                  </span>
                </h3>
                {c.gradingMode === "WEIGHTED_CATEGORIES" && (
                  <div className="small muted" style={{ marginBottom: 6 }}>
                    Weighted: {c.categories.map((k) => `${k.name} ${k.weight}%`).join(" · ")}
                  </div>
                )}
                <table className="list">
                  <thead>
                    <tr>
                      <th>Due</th>
                      <th>Assignment</th>
                      <th className="num">Grade</th>
                      <th>Code</th>
                      <th>Teacher&rsquo;s remark</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.assignments.map((a) => {
                      const m = row.marks[a.id];
                      return (
                        <tr key={a.id}>
                          <td>{date(a.dueOn)}</td>
                          <td>
                            {a.name}
                            {a.category && <div className="small muted">{a.category}</div>}
                          </td>
                          <td className="num">
                            {m.points === null ? "" : `${m.points}/${a.isExtraCredit ? "extra" : a.pointsPossible}${m.isLate ? " late" : ""}`}
                          </td>
                          <td>
                            {m.code ? (
                              <b title={m.codeLabel ?? undefined}>{m.code}</b>
                            ) : m.state === "handed-in" ? (
                              <span className="muted">handed in</span>
                            ) : m.state === "not-graded" ? (
                              <span className="muted">not graded yet</span>
                            ) : (
                              ""
                            )}
                          </td>
                          <td>{m.comment ?? ""}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {c.notGraded.length > 0 && (
                  <div className="small muted" style={{ marginTop: 6 }}>
                    In the gradebook with no grade entered yet: {c.notGraded.join(", ")}.
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
