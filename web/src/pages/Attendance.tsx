import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";
import type { AttendanceDay, AttendanceStatus, SchoolClass } from "../api/types";
import { ATTENDANCE_OPTIONS } from "../api/attendance";
import { Empty, Spinner, errorMessage, useToast } from "../components/common";

/// Taking the roll. One record per student per day, and each tap saves at once:
/// a teacher with a class in front of them should not have a Save button to forget.
export function Attendance() {
  const toast = useToast();
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [classId, setClassId] = useState("");
  const [date, setDate] = useState<string | null>(null);
  const [day, setDay] = useState<AttendanceDay | null>(null);
  const [today, setToday] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ classes: SchoolClass[] }>("/classes")
      .then((r) => setClasses(r.classes))
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    try {
      const query = new URLSearchParams();
      if (date) query.set("date", date);
      if (classId) query.set("classId", classId);
      const loaded = await api<AttendanceDay>(`/attendance?${query}`);
      setDay(loaded);
      // The first answer tells us what "today" is on the school's clock.
      setToday((t) => t ?? loaded.date);
      setError(null);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [date, classId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(
    updates: { studentId: string; status: AttendanceStatus | null; note?: string | null }[],
  ) {
    if (!day) return;
    // Show it straight away; put it back if the server says no.
    const previous = day;
    setDay({
      ...day,
      students: day.students.map((row) => {
        const update = updates.find((u) => u.studentId === row.student.id);
        if (!update) return row;
        if (update.status === null) return { ...row, record: null };
        const option = ATTENDANCE_OPTIONS.find((o) => o.status === update.status)!;
        return {
          ...row,
          record: {
            date: day.date,
            status: update.status,
            code: option.code,
            note: update.note === undefined ? (row.record?.note ?? null) : update.note,
          },
        };
      }),
    });

    try {
      await api("/attendance", { method: "PUT", body: { date: day.date, records: updates } });
    } catch (caught) {
      setDay(previous);
      toast.show(errorMessage(caught), "bad");
    }
  }

  if (loading) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;

  const rows = day?.students ?? [];
  const unrecorded = rows.filter((r) => !r.record);
  const counts = ATTENDANCE_OPTIONS.map((o) => ({
    ...o,
    n: rows.filter((r) => r.record?.status === o.status).length,
  }));

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">Attendance</div>
          <h1>Roll for {day?.date}</h1>
          <div className="small muted">
            {rows.length - unrecorded.length} of {rows.length} recorded
            {unrecorded.length === 0 ? "" : ` · ${unrecorded.length} still to do`}
          </div>
        </div>
        <div className="row">
          <select value={classId} onChange={(e) => setClassId(e.target.value)} style={{ width: 220 }}>
            <option value="">All my students</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={date ?? day?.date ?? ""}
            max={today ?? undefined}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            style={{ width: 160 }}
          />
          <button
            disabled={unrecorded.length === 0 || !!day?.noClasses}
            onClick={() =>
              save(unrecorded.map((r) => ({ studentId: r.student.id, status: "PRESENT" as const })))
            }
          >
            Mark the rest present
          </button>
        </div>
      </div>

      {day?.noClasses && (
        <div className="notice warn">
          No classes on {day.date}: {day.noClasses}. Attendance is not taken that day.
        </div>
      )}

      {rows.length === 0 ? (
        <div className="card">
          <Empty title="No students here">
            {classId
              ? "This class has no students enrolled."
              : "You are not assigned to a class with students yet."}
          </Empty>
        </div>
      ) : (
        <div className="card">
          <div className="row small" style={{ marginBottom: 10, flexWrap: "wrap" }}>
            {counts.map((o) => (
              <span key={o.status} className="chip">
                {o.code} {o.n}
              </span>
            ))}
          </div>
          <table className="list">
            <thead>
              <tr>
                <th>Student</th>
                <th>
                  {ATTENDANCE_OPTIONS.map((o) => `${o.code} ${o.label}`).join(" · ")}
                </th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ student, record }) => (
                <tr key={student.id}>
                  <td>{student.displayName}</td>
                  <td>
                    <div className="row" style={{ gap: 4 }}>
                      {ATTENDANCE_OPTIONS.map((o) => {
                        const active = record?.status === o.status;
                        return (
                          <button
                            key={o.status}
                            className={active ? "" : "secondary"}
                            title={`${o.label}${active ? " (tap again to clear)" : ""}`}
                            aria-pressed={active}
                            // No classes that day: nothing can be recorded, but a mark made
                            // before the closure was entered can still be tapped off.
                            disabled={!!day?.noClasses && !active}
                            onClick={() =>
                              save([{ studentId: student.id, status: active ? null : o.status }])
                            }
                          >
                            {o.code}
                          </button>
                        );
                      })}
                    </div>
                  </td>
                  <td>
                    <input
                      key={`${student.id}-${record?.note ?? ""}`}
                      defaultValue={record?.note ?? ""}
                      disabled={!record}
                      placeholder={record ? "Optional note" : "Pick a code first"}
                      maxLength={500}
                      onBlur={(e) => {
                        const note = e.target.value.trim() || null;
                        if (record && note !== record.note) {
                          void save([{ studentId: student.id, status: record.status, note }]);
                        }
                      }}
                    />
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
