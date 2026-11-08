import { api } from "../api/client";
import type { AttendanceHistory, FamilyStudent } from "../api/types";
import { ATTENDANCE_OPTIONS } from "../api/attendance";
import { useAccess } from "../auth/roles";
import { Empty, Spinner, useAsync } from "../components/common";

const longDate = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

/// What a parent or a student sees of attendance: the last two months, read-only,
/// for each child the account is entitled to.
export function FamilyAttendance() {
  const access = useAccess();
  const { data, loading, error } = useAsync(async () => {
    const { students } = await api<{ students: FamilyStudent[] }>("/family/students");
    return Promise.all(
      students.map((s) => api<AttendanceHistory>(`/attendance/students/${s.student.id}`)),
    );
  }, []);

  if (loading) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;

  const histories = data ?? [];

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">Attendance</div>
          <h1>{access.isStudent ? "Your attendance" : "Attendance"}</h1>
          <div className="small muted">The last two months, as the teachers recorded it.</div>
        </div>
      </div>

      {histories.length === 0 && (
        <div className="card">
          <Empty title="Nothing to show yet">No student is linked to this account.</Empty>
        </div>
      )}

      {histories.map((h) => (
        <div className="card" key={h.student.id}>
          {!access.isStudent && <h2>{h.student.displayName}</h2>}
          <div className="row small" style={{ marginBottom: 10, flexWrap: "wrap" }}>
            {ATTENDANCE_OPTIONS.map((o) => (
              <span key={o.status} className="chip">
                {o.label} {h.summary.counts[o.status]}
              </span>
            ))}
          </div>
          {h.records.length === 0 ? (
            <div className="small muted">Nothing has been recorded in this period.</div>
          ) : (
            <table className="list">
              <thead>
                <tr>
                  <th>Day</th>
                  <th>Attendance</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {h.records.map((r) => (
                  <tr key={r.date}>
                    <td>{longDate(r.date)}</td>
                    <td>
                      <b>{r.code}</b>{" "}
                      <span className="muted">
                        {ATTENDANCE_OPTIONS.find((o) => o.status === r.status)?.label}
                      </span>
                    </td>
                    <td>{r.note ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
    </div>
  );
}
