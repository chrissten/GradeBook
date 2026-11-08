import { useState } from "react";
import { Link } from "react-router-dom";
import { api, download } from "../api/client";
import type { Student, User } from "../api/types";
import { Dialog, Field, Spinner, errorMessage, useAsync, useToast } from "../components/common";

/// The children themselves, as records rather than accounts: most students never
/// sign in, and a student record has to outlive any login attached to it. This is
/// where a child enters the school — everything else (a class roster, a parent
/// link, a student login) points back at a row made here.
export function StudentRecords() {
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Student | null>(null);

  const { data, loading, error, reload } = useAsync(async () => {
    const [students, logins] = await Promise.all([
      api<{ students: Student[] }>("/students?includeInactive=true"),
      // Which children sign in for themselves, so the column can say so.
      api<{ users: User[] }>("/users?role=STUDENT&includeInactive=true"),
    ]);
    return { students: students.students, logins: logins.users };
  }, []);

  if (loading) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;
  if (!data) return null;

  const needle = query.trim().toLowerCase();
  const shown = data.students.filter(
    (student) =>
      (includeInactive || student.isActive) &&
      (needle === "" ||
        student.displayName.toLowerCase().includes(needle) ||
        (student.studentNumber ?? "").toLowerCase().includes(needle)),
  );

  const loginFor = (studentId: string) => data.logins.find((u) => u.studentId === studentId);

  async function setActive(student: Student, isActive: boolean) {
    try {
      await api(`/students/${student.id}`, { method: "PATCH", body: { isActive } });
      toast.show(isActive ? "Back on the roll." : "Marked inactive.");
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  return (
    <div className="card">
      <div className="row spread" style={{ marginBottom: 10, gap: 10 }}>
        <h2 style={{ margin: 0 }}>Students · {shown.length}</h2>
        <div className="row" style={{ gap: 8 }}>
          <input
            placeholder="Search name or number"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <label className="row small" style={{ gap: 6 }}>
            <input
              type="checkbox"
              style={{ width: "auto" }}
              checked={includeInactive}
              onChange={(e) => setIncludeInactive(e.target.checked)}
            />
            Show inactive
          </label>
          <button
            className="secondary"
            onClick={() =>
              download(
                `/reports/students.xlsx?includeInactive=${includeInactive}`,
                "student-roster.xlsx",
              ).catch((caught) => toast.show(errorMessage(caught), "bad"))
            }
          >
            Export roster
          </button>
          <button onClick={() => setAdding(true)}>Add a student</button>
        </div>
      </div>

      <table className="list">
        <thead>
          <tr>
            <th>Student</th>
            <th>Number</th>
            <th>Grade</th>
            <th>Signs in</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shown.map((student) => {
            const login = loginFor(student.id);
            return (
              <tr key={student.id} style={student.isActive ? undefined : { opacity: 0.55 }}>
                <td>
                  <b>{student.displayName}</b>
                  {!student.isActive && <div className="small muted">No longer at the school</div>}
                </td>
                <td className="muted">{student.studentNumber ?? "—"}</td>
                <td className="muted">{student.gradeLevel ?? "—"}</td>
                <td className="small muted">
                  {login ? login.username : "No login of their own"}
                </td>
                <td className="num">
                  <div className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
                    <button
                      className="ghost small"
                      title="Every class, every mark, as a spreadsheet"
                      onClick={() =>
                        download(
                          `/reports/students/${student.id}/transcript.xlsx`,
                          `${student.displayName}.xlsx`,
                        ).catch((caught) => toast.show(errorMessage(caught), "bad"))
                      }
                    >
                      Transcript
                    </button>
                    <Link className="small" to={`/students/${student.id}`}>
                      Notes
                    </Link>
                    <button className="ghost small" onClick={() => setEditing(student)}>
                      Edit
                    </button>
                    <button
                      className="ghost small"
                      onClick={() => setActive(student, !student.isActive)}
                    >
                      {student.isActive ? "Mark inactive" : "Reactivate"}
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
          {shown.length === 0 && (
            <tr>
              <td colSpan={5} className="small muted">
                {data.students.length === 0
                  ? "No students yet. Add them here, then put them in a class."
                  : "Nothing matches that search."}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <p className="small muted" style={{ marginTop: 10 }}>
        <b>Transcript</b> is one child's whole record — every class, every mark, the final grades
        and their remarks. <b>Export roster</b> is the list above with guardians, logins and
        classes, plus a sheet of the classes themselves.
      </p>
      <p className="small muted" style={{ marginTop: 10 }}>
        A student is marked inactive rather than deleted: the marks already recorded still have to
        add up. Linking a parent, or giving a child a login of their own, is done from{" "}
        <b>Accounts</b>.
      </p>

      {(adding || editing) && (
        <StudentDialog
          student={editing}
          onClose={() => {
            setAdding(false);
            setEditing(null);
          }}
          onDone={() => {
            setAdding(false);
            setEditing(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function StudentDialog({
  student,
  onClose,
  onDone,
}: {
  student: Student | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [firstName, setFirstName] = useState(student?.firstName ?? "");
  const [lastName, setLastName] = useState(student?.lastName ?? "");
  const [preferredName, setPreferredName] = useState(student?.preferredName ?? "");
  const [studentNumber, setStudentNumber] = useState(student?.studentNumber ?? "");
  const [gradeLevel, setGradeLevel] = useState(student?.gradeLevel ?? "");
  const [birthDate, setBirthDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (student) {
        await api(`/students/${student.id}`, {
          method: "PATCH",
          body: {
            firstName,
            lastName,
            preferredName: preferredName || null,
            studentNumber: studentNumber || null,
            gradeLevel: gradeLevel || null,
          },
        });
        toast.show("Saved.");
      } else {
        await api("/students", {
          method: "POST",
          body: {
            firstName,
            lastName,
            ...(preferredName ? { preferredName } : {}),
            ...(studentNumber ? { studentNumber } : {}),
            ...(gradeLevel ? { gradeLevel } : {}),
            ...(birthDate ? { birthDate } : {}),
          },
        });
        toast.show("Added.");
      }
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={student ? `Edit ${student.displayName}` : "Add a student"}
      onClose={onClose}
      footer={
        <>
          <button className="secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="student-form" disabled={busy}>
            {busy ? "Saving…" : student ? "Save" : "Add"}
          </button>
        </>
      }
    >
      <form id="student-form" onSubmit={submit}>
        {error && (
          <div className="notice error" style={{ marginBottom: 12 }}>
            {error}
          </div>
        )}
        <div className="fields">
          <Field label="First name">
            <input value={firstName} onChange={(e) => setFirstName(e.target.value)} required />
          </Field>
          <Field label="Last name">
            <input value={lastName} onChange={(e) => setLastName(e.target.value)} required />
          </Field>
        </div>
        <div className="fields">
          <Field label="Preferred name" hint="What the grid calls them, if it is not the first name.">
            <input value={preferredName} onChange={(e) => setPreferredName(e.target.value)} />
          </Field>
          <Field label="Grade" hint="3, 4, K…">
            <input value={gradeLevel} onChange={(e) => setGradeLevel(e.target.value)} />
          </Field>
        </div>
        <div className="fields">
          <Field label="Student number" hint="The school's own, if it has one.">
            <input value={studentNumber} onChange={(e) => setStudentNumber(e.target.value)} />
          </Field>
          {!student && (
            <Field label="Date of birth">
              <input type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />
            </Field>
          )}
        </div>
      </form>
    </Dialog>
  );
}
