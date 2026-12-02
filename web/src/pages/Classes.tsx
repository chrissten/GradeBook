import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { formatRange } from "../api/calendar";
import { addDays } from "../api/plans";
import type { Gradebook, PlanAwaiting, SchoolClass, User } from "../api/types";
import { useAccess } from "../auth/roles";
import { Dialog, Empty, Field, Spinner, errorMessage, useAsync, useToast } from "../components/common";

/// The classes a teacher has, laid out the way the SchoolCues Subjects screen
/// lays them out — a card each, carrying the facts a teacher checks before
/// opening anything: who it is for, how it is graded, and how much of it is
/// published. The published/unpublished split is on the card because that is the
/// question being asked when this screen is open.
export function Classes() {
  const access = useAccess();
  const [query, setQuery] = useState("");
  const [letter, setLetter] = useState("All");
  const [creating, setCreating] = useState(false);

  const { data, loading, error, reload } = useAsync(async () => {
    const [classes, gradebooks, teachers] = await Promise.all([
      api<{ classes: SchoolClass[] }>("/classes"),
      api<{ gradebooks: Gradebook[] }>("/gradebooks"),
      api<{ users: User[] }>("/users?canTeach=true"),
    ]);
    return {
      classes: classes.classes,
      gradebooks: gradebooks.gradebooks,
      teachers: teachers.users,
    };
  }, []);

  if (loading) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;

  const all = data?.classes ?? [];
  const gradebooks = data?.gradebooks ?? [];

  const classes = all.filter((schoolClass) => {
    const matchesLetter = letter === "All" || schoolClass.name.toUpperCase().startsWith(letter);
    const matchesQuery =
      query.trim() === "" ||
      `${schoolClass.name} ${schoolClass.subject ?? ""}`.toLowerCase().includes(query.toLowerCase());
    return matchesLetter && matchesQuery;
  });

  const letters = ["All", ...Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i))];
  const present = new Set(all.map((c) => c.name[0]?.toUpperCase()));

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">Grade Book</div>
          <h1>Subjects</h1>
        </div>
        <div className="row wrap">
          <input
            style={{ width: 220 }}
            placeholder="Search subjects"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {access.isAdmin && <button onClick={() => setCreating(true)}>New class</button>}
        </div>
      </div>

      <PlansAwaiting />

      <div className="alphabet">
        {letters.map((option) => (
          <button
            key={option}
            className={`alpha ${letter === option ? "active" : ""}`}
            disabled={option !== "All" && !present.has(option)}
            onClick={() => setLetter(option)}
          >
            {option}
          </button>
        ))}
      </div>

      {classes.length === 0 && (
        <div className="card">
          <Empty title="No classes here">
            {all.length === 0
              ? access.isAdmin
                ? "None yet. A class is a subject one teacher meets — make one, put a teacher on it, and enrol the children."
                : "An administrator creates classes and puts teachers on them. Once you are on one, it appears here."
              : "Nothing matches that search."}
          </Empty>
        </div>
      )}

      <div className="subjects">
        {classes.map((schoolClass) => {
          const books = gradebooks.filter((g) => g.sectionId === schoolClass.id);
          const primary = books[0];
          const published = books.filter((b) => b.publishGrades).length;

          return (
            <div className="subject" key={schoolClass.id}>
              <div className="subject-head">
                <Link
                  className="subject-name"
                  to={primary ? `/gradebooks/${primary.id}` : `/classes/${schoolClass.id}`}
                >
                  {schoolClass.name}
                </Link>
                <span className="subject-count" title="Students enrolled">
                  {schoolClass.studentCount ?? 0}
                </span>
              </div>

              <dl className="subject-facts">
                {schoolClass.subject && (
                  <>
                    <dt>Subject</dt>
                    <dd>{schoolClass.subject}</dd>
                  </>
                )}
                {schoolClass.period && (
                  <>
                    <dt>Period</dt>
                    <dd>{schoolClass.period}</dd>
                  </>
                )}
                <dt>Covers</dt>
                <dd>{books.length > 1 ? `${books.length} gradebooks` : (primary?.termName ?? "The whole year")}</dd>
                <dt>Grade method</dt>
                <dd>
                  {primary
                    ? primary.gradingMode === "WEIGHTED_CATEGORIES"
                      ? "Weighted categories"
                      : "Total points"
                    : "—"}
                </dd>
              </dl>

              {primary ? (
                books.length === 1 ? (
                  <div className="subject-counts">
                    {published === 1 ? <span className="good">Grades published to families</span> : <span>Not published to families</span>}
                  </div>
                ) : (
                  <div className="subject-counts">
                    <span className="good">{published} published</span>
                    <span>{books.length - published} unpublished</span>
                  </div>
                )
              ) : (
                <div className="small muted">No gradebook yet.</div>
              )}

              <div className="subject-links">
                <Link to={`/classes/${schoolClass.id}`}>Roster and gradebooks</Link>
                {primary && <Link to={`/gradebooks/${primary.id}/setup`}>Set up</Link>}
              </div>
            </div>
          );
        })}
      </div>

      {creating && (
        <NewClassDialog
          teachers={data?.teachers ?? []}
          onClose={() => setCreating(false)}
          onCreated={reload}
        />
      )}
    </div>
  );
}

/// A class is the unit the whole teacher layer turns on: a teacher sees the
/// classes they are on, a family sees the classes their child is in. Only an
/// administrator makes one.
function NewClassDialog({
  teachers,
  onClose,
  onCreated,
}: {
  teachers: User[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [period, setPeriod] = useState("");
  const [room, setRoom] = useState("");
  const [gradeLevel, setGradeLevel] = useState("");
  const [teacherIds, setTeacherIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggle(id: string) {
    setTeacherIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await api<SchoolClass>("/classes", {
        method: "POST",
        body: {
          name,
          ...(subject ? { subject } : {}),
          ...(period ? { period } : {}),
          ...(room ? { room } : {}),
          ...(gradeLevel ? { gradeLevel } : {}),
          teacherIds,
        },
      });
      toast.show("Class created.");
      onCreated();
      navigate(`/classes/${created.id}`);
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="New class"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="class-form" disabled={busy}>
            {busy ? "Creating…" : "Create"}
          </button>
        </>
      }
    >
      <form id="class-form" onSubmit={submit}>
        {error && (
          <div className="notice error" style={{ marginBottom: 12 }}>
            {error}
          </div>
        )}
        <Field label="Name" hint="What it is called on a timetable: Math 7, LS Religion.">
          <input value={name} onChange={(e) => setName(e.target.value)} required />
        </Field>
        <div className="fields">
          <Field label="Course code" hint="The school's own, if it has one.">
            <input value={subject} onChange={(e) => setSubject(e.target.value)} />
          </Field>
          <Field label="Grade">
            <input value={gradeLevel} onChange={(e) => setGradeLevel(e.target.value)} />
          </Field>
        </div>
        <div className="fields">
          <Field label="Period">
            <input value={period} onChange={(e) => setPeriod(e.target.value)} />
          </Field>
          <Field label="Room">
            <input value={room} onChange={(e) => setRoom(e.target.value)} />
          </Field>
        </div>

        <Field
          label="Teachers"
          hint="The first one ticked leads it and owns the gradebook. Until somebody is on it, only administrators can see the class."
        >
          <div className="stack" style={{ gap: 4, maxHeight: 180, overflowY: "auto" }}>
            {teachers.length === 0 && (
              <div className="small muted">
                No teacher accounts yet — make one under People, then come back.
              </div>
            )}
            {teachers.map((teacher) => (
              <label className="row small" key={teacher.id} style={{ gap: 8 }}>
                <input
                  type="checkbox"
                  style={{ width: "auto" }}
                  checked={teacherIds.includes(teacher.id)}
                  onChange={() => toggle(teacher.id)}
                />
                {teacher.name}
              </label>
            ))}
          </div>
        </Field>
      </form>
    </Dialog>
  );
}

/// Plans with weeks still to publish: an administrator sees every class's (to look over a
/// proposed plan before it goes to families), a teacher their own. Nothing is shown when there is
/// nothing to publish.
function PlansAwaiting() {
  const { data } = useAsync(() => api<{ classes: PlanAwaiting[] }>("/plans/awaiting"), []);
  const waiting = data?.classes ?? [];
  if (waiting.length === 0) return null;
  return (
    <div className="card">
      <h2 style={{ margin: "0 0 4px" }}>Lesson plans waiting to be published</h2>
      <div className="small muted" style={{ marginBottom: 8 }}>
        Weeks from now on that teachers and administrators can read and families cannot yet.
      </div>
      <table className="list">
        <tbody>
          {waiting.map((c) => (
            <tr key={c.classId}>
              <td>
                <strong>{c.className}</strong>
                {c.teachers.length > 0 && <span className="muted"> · {c.teachers.join(", ")}</span>}
              </td>
              <td className="muted">
                {c.draftWeeks} {c.draftWeeks === 1 ? "week" : "weeks"} ·{" "}
                {formatRange(addDays(c.firstWeek, 1), addDays(c.lastWeek, 5))}
              </td>
              <td className="num">
                <Link to={`/classes/${c.classId}/plan?date=${addDays(c.firstWeek, 1)}`}>Review the plan →</Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
