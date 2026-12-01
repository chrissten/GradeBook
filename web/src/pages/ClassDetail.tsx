import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, download } from "../api/client";
import type { Gradebook, SchoolClass, Student, Term, User } from "../api/types";
import { useAccess } from "../auth/roles";
import { Dialog, Field, Spinner, errorMessage, useAsync, useToast } from "../components/common";
import { ResourcesCard } from "../components/Resources";

interface RosterEntry {
  student: Student;
  enrolledOn: string;
  droppedOn: string | null;
}

export function ClassDetail() {
  const { classId } = useParams();
  const access = useAccess();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(false);

  const { data, loading, error, reload } = useAsync(async () => {
    const [classes, roster, gradebooks, terms, templates, staff, everyone] = await Promise.all([
      api<{ classes: SchoolClass[] }>("/classes"),
      api<{ students: RosterEntry[] }>(`/classes/${classId}/students`),
      api<{ gradebooks: Gradebook[] }>(`/gradebooks?classId=${classId}`),
      api<{ terms: Term[] }>("/terms"),
      // Templates and other gradebooks are both things to preload from.
      api<{ gradebooks: Gradebook[] }>("/gradebooks?templates=include"),
      // Who could be put on this class. Teachers may read this list too — it is
      // how a class is handed to a colleague.
      api<{ users: User[] }>("/users?canTeach=true"),
      // Everyone the caller may enrol. An admin sees the school; a teacher sees
      // only the children already in their own classes, which is why enrolling
      // is an administrator's job.
      api<{ students: Student[] }>("/students"),
    ]);
    return {
      schoolClass: classes.classes.find((c) => c.id === classId) ?? null,
      roster: roster.students,
      gradebooks: gradebooks.gradebooks,
      terms: terms.terms,
      sources: templates.gradebooks,
      teachers: staff.users,
      allStudents: everyone.students,
    };
  }, [classId]);

  if (loading) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;
  if (!data?.schoolClass) return <div className="notice error">That class was not found.</div>;

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">
            <Link to="/classes">Classes</Link>
          </div>
          <h1>{data.schoolClass.name}</h1>
          <div className="small muted">
            {[
              data.schoolClass.subject,
              data.schoolClass.period && `Period ${data.schoolClass.period}`,
              data.schoolClass.room,
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>
        <div className="row">
          <Link className="btn secondary" to={`/classes/${classId}/plan`}>
            Lesson plan
          </Link>
          {access.isAdmin && (
            <button className="secondary" onClick={() => setEditing(true)}>
              Edit class
            </button>
          )}
          <button onClick={() => setCreating(true)}>New gradebook</button>
        </div>
      </div>

      <div className="card">
        <h2>Gradebooks</h2>
        {data.gradebooks.length === 0 ? (
          <div className="small muted">
            None yet. A new gradebook can start empty, or be preloaded from a template or last
            year&rsquo;s class — categories, weights and assignments come across, marks never do.
          </div>
        ) : (
          <table className="list">
            <thead>
              <tr>
                <th>Name</th>
                <th>Term</th>
                <th className="num">Assignments</th>
                <th>Families</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.gradebooks.map((gradebook) => (
                <tr key={gradebook.id}>
                  <td>
                    <Link to={`/gradebooks/${gradebook.id}`}>{gradebook.name}</Link>
                  </td>
                  <td className="muted">{gradebook.termName ?? "—"}</td>
                  <td className="num">{gradebook.assignmentCount ?? 0}</td>
                  <td>
                    <span className="chip">
                      {gradebook.publishGrades ? "Published" : "Not published"}
                    </span>
                  </td>
                  <td className="num">
                    <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}>
                      <Link className="small" to={`/gradebooks/${gradebook.id}/setup`}>
                        Set up
                      </Link>
                      <button
                        className="ghost small"
                        onClick={() =>
                          download(
                            `/reports/gradebooks/${gradebook.id}/grades.xlsx`,
                            `${gradebook.name}.xlsx`,
                          )
                        }
                      >
                        Export
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <ResourcesCard classId={classId!} />

      <TeachersCard
        classId={classId!}
        teacherIds={data.schoolClass.teacherIds ?? []}
        candidates={data.teachers}
        canEdit={access.isAdmin}
        onChanged={reload}
      />

      <RosterCard
        classId={classId!}
        roster={data.roster}
        candidates={data.allStudents}
        canEdit={access.isAdmin}
        onChanged={reload}
      />

      {editing && data.schoolClass && (
        <EditClassDialog
          schoolClass={data.schoolClass}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            reload();
          }}
        />
      )}

      {creating && (
        <NewGradebookDialog
          classId={classId!}
          className={data.schoolClass.name}
          terms={data.terms}
          sources={data.sources}
          onClose={() => setCreating(false)}
          onCreated={reload}
        />
      )}
    </div>
  );
}

/// Who is in the class. Enrolment is what makes a parent's and a student's view
/// hold anything at all, and it is an administrator's to change: a teacher can
/// only see the children already in their own classes, so they have nobody else
/// to add.
function RosterCard({
  classId,
  roster,
  candidates,
  canEdit,
  onChanged,
}: {
  classId: string;
  roster: RosterEntry[];
  candidates: Student[];
  canEdit: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [enrolling, setEnrolling] = useState(false);

  async function drop(student: Student) {
    try {
      await api(`/classes/${classId}/students/${student.id}`, { method: "DELETE" });
      toast.show(`${student.displayName} dropped.`);
      onChanged();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  const enrolled = new Set(roster.map((entry) => entry.student.id));

  return (
    <div className="card">
      <div className="row spread" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>Roster · {roster.length}</h2>
        {canEdit && <button onClick={() => setEnrolling(true)}>Enrol students</button>}
      </div>

      {roster.length === 0 ? (
        <div className="small muted">
          Nobody yet. Until a child is enrolled, their parents see nothing of this class.
        </div>
      ) : (
        <table className="list">
          <thead>
            <tr>
              <th>Student</th>
              <th>Number</th>
              <th>Grade</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {roster.map((entry) => (
              <tr key={entry.student.id}>
                <td>
                  <Link to={`/students/${entry.student.id}`} title="Notes about this student">
                    {entry.student.displayName}
                  </Link>
                </td>
                <td className="muted">{entry.student.studentNumber ?? "—"}</td>
                <td className="muted">{entry.student.gradeLevel ?? "—"}</td>
                <td className="num">
                  {canEdit && (
                    <button className="ghost small" onClick={() => drop(entry.student)}>
                      Drop
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {canEdit && (
        <p className="small muted" style={{ marginTop: 10 }}>
          Dropping a child keeps every mark they have already been given — the enrolment is marked
          dropped rather than deleted, because the marks still have to add up. Enrolling them again
          picks up where they left off.
        </p>
      )}

      {enrolling && (
        <EnrolDialog
          classId={classId}
          candidates={candidates.filter((student) => !enrolled.has(student.id))}
          onClose={() => setEnrolling(false)}
          onDone={() => {
            setEnrolling(false);
            onChanged();
          }}
        />
      )}
    </div>
  );
}

function EnrolDialog({
  classId,
  candidates,
  onClose,
  onDone,
}: {
  classId: string;
  candidates: Student[];
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const needle = query.trim().toLowerCase();
  const shown = candidates.filter(
    (student) => needle === "" || student.displayName.toLowerCase().includes(needle),
  );

  async function submit() {
    setBusy(true);
    try {
      await api(`/classes/${classId}/students`, {
        method: "POST",
        body: { studentIds: picked },
      });
      toast.show(`${picked.length} enrolled.`);
      onDone();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Enrol students"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button disabled={busy || picked.length === 0} onClick={submit}>
            {busy ? "Enrolling…" : `Enrol ${picked.length || ""}`.trim()}
          </button>
        </>
      }
    >
      {candidates.length === 0 ? (
        <div className="small muted">
          Everybody on the roll is already in this class. New children are added under
          <b> People → Students</b>.
        </div>
      ) : (
        <>
          <Field label="Search">
            <input
              placeholder="Name"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoFocus
            />
          </Field>
          <div className="stack" style={{ gap: 4, maxHeight: 280, overflowY: "auto" }}>
            {shown.map((student) => (
              <label className="row small" key={student.id} style={{ gap: 8 }}>
                <input
                  type="checkbox"
                  style={{ width: "auto" }}
                  checked={picked.includes(student.id)}
                  onChange={() =>
                    setPicked((ids) =>
                      ids.includes(student.id)
                        ? ids.filter((x) => x !== student.id)
                        : [...ids, student.id],
                    )
                  }
                />
                {student.displayName}
                {student.gradeLevel && <span className="muted">· Grade {student.gradeLevel}</span>}
              </label>
            ))}
            {shown.length === 0 && <div className="small muted">Nothing matches that search.</div>}
          </div>
        </>
      )}
    </Dialog>
  );
}

/// The facts on the class card: what it is called, and where and when it meets.
function EditClassDialog({
  schoolClass,
  onClose,
  onSaved,
}: {
  schoolClass: SchoolClass;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(schoolClass.name);
  const [subject, setSubject] = useState(schoolClass.subject ?? "");
  const [idCode, setIdCode] = useState(schoolClass.idCode ?? "");
  const [period, setPeriod] = useState(schoolClass.period ?? "");
  const [room, setRoom] = useState(schoolClass.room ?? "");
  const [gradeLevel, setGradeLevel] = useState(schoolClass.gradeLevel ?? "");
  const [isActive, setIsActive] = useState(schoolClass.isActive);
  const [acceptsHomework, setAcceptsHomework] = useState(schoolClass.acceptsHomework);
  const [weeklyProgressReport, setWeeklyProgressReport] = useState(
    schoolClass.weeklyProgressReport,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/classes/${schoolClass.id}`, {
        method: "PATCH",
        body: {
          name,
          subject: subject || null,
          // Blank leaves the ID code to be worked out from the class's name, as before.
          ...(idCode.trim() || schoolClass.idCode ? { idCode: idCode.trim() || null } : {}),
          period: period || null,
          room: room || null,
          gradeLevel: gradeLevel || null,
          isActive,
          acceptsHomework,
          weeklyProgressReport,
        },
      });
      toast.show("Saved.");
      onSaved();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Edit ${schoolClass.name}`}
      onClose={onClose}
      footer={
        <>
          <button className="secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="edit-class-form" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <form id="edit-class-form" onSubmit={submit}>
        {error && (
          <div className="notice error" style={{ marginBottom: 12 }}>
            {error}
          </div>
        )}
        <Field label="Name">
          <input value={name} onChange={(e) => setName(e.target.value)} required />
        </Field>
        <div className="fields">
          <Field label="Course code">
            <input value={subject} onChange={(e) => setSubject(e.target.value)} />
          </Field>
          <Field label="Grade">
            <input value={gradeLevel} onChange={(e) => setGradeLevel(e.target.value)} />
          </Field>
        </div>
        <Field
          label="Assignment ID prefix"
          hint="The class part of each homework ID, for example Alg2 in 2627_Alg2_5.1_Exercises. Letters and digits only. Changing it affects new assignments, not ones that already have an ID."
        >
          <input
            value={idCode}
            onChange={(e) => setIdCode(e.target.value)}
            placeholder="Worked out from the name"
            maxLength={20}
            pattern="[A-Za-z0-9][A-Za-z0-9.\-]*"
          />
        </Field>
        <div className="fields">
          <Field label="Period">
            <input value={period} onChange={(e) => setPeriod(e.target.value)} />
          </Field>
          <Field label="Room">
            <input value={room} onChange={(e) => setRoom(e.target.value)} />
          </Field>
        </div>
        <label className="row small" style={{ gap: 8 }}>
          <input
            type="checkbox"
            style={{ width: "auto" }}
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
          />
          Still running this year
        </label>
        <label className="row small" style={{ gap: 8, marginTop: 8 }}>
          <input
            type="checkbox"
            style={{ width: "auto" }}
            checked={acceptsHomework}
            onChange={(e) => setAcceptsHomework(e.target.checked)}
          />
          Accepts homework through the dropbox
        </label>
        <div className="small muted" style={{ marginLeft: 24 }}>
          Students can then pick this class, and its published assignments, on the public
          dropbox page. Its teachers are emailed each hand-in.
        </div>
        <label className="row small" style={{ gap: 8, marginTop: 8 }}>
          <input
            type="checkbox"
            style={{ width: "auto" }}
            checked={weeklyProgressReport}
            onChange={(e) => setWeeklyProgressReport(e.target.checked)}
          />
          Send families a weekly progress report
        </label>
        <div className="small muted" style={{ marginLeft: 24 }}>
          Friday afternoon, school time: each family gets their child's grade in this class and
          what is outstanding. Only published gradebooks are included.
        </div>
      </form>
    </Dialog>
  );
}

/// Who teaches this class — which is the whole of what the teacher layer means:
/// a teacher sees the classes they are on here, and nothing else anywhere.
/// Administrators are the ones who put them there.
function TeachersCard({
  classId,
  teacherIds,
  candidates,
  canEdit,
  onChanged,
}: {
  classId: string;
  teacherIds: string[];
  candidates: User[];
  canEdit: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [adding, setAdding] = useState("");
  const on = candidates.filter((t) => teacherIds.includes(t.id));
  const off = candidates.filter((t) => !teacherIds.includes(t.id));

  async function put(teacherId: string, isPrimary: boolean) {
    try {
      await api(`/classes/${classId}/teachers/${teacherId}`, {
        method: "PUT",
        body: { isPrimary },
      });
      toast.show("Saved.");
      onChanged();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function remove(teacherId: string) {
    try {
      await api(`/classes/${classId}/teachers/${teacherId}`, { method: "DELETE" });
      toast.show("Removed.");
      onChanged();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  return (
    <div className="card">
      <h2>Teachers · {on.length}</h2>
      <p className="small muted">
        A teacher sees this class — its roster, its gradebooks and its marks — because they are on
        this list, and sees no class they are not on.
        {!canEdit && " An administrator maintains it."}
      </p>

      {on.length === 0 ? (
        <div className="small muted">Nobody yet. Until someone is on it, only administrators can see this class.</div>
      ) : (
        <table className="list">
          <tbody>
            {on.map((teacher) => (
              <tr key={teacher.id}>
                <td>
                  <b>{teacher.name}</b>
                  <div className="small muted">{teacher.email}</div>
                </td>
                <td className="num">
                  {canEdit && (
                    <button className="ghost small" onClick={() => remove(teacher.id)}>
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {canEdit && off.length > 0 && (
        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          <select value={adding} onChange={(e) => setAdding(e.target.value)} style={{ maxWidth: 280 }}>
            <option value="">Add a teacher…</option>
            {off.map((teacher) => (
              <option key={teacher.id} value={teacher.id}>
                {teacher.name}
              </option>
            ))}
          </select>
          <button
            className="secondary"
            disabled={!adding}
            onClick={async () => {
              await put(adding, on.length === 0);
              setAdding("");
            }}
          >
            Add
          </button>
        </div>
      )}
    </div>
  );
}

function NewGradebookDialog({
  classId,
  className,
  terms,
  sources,
  onClose,
  onCreated,
}: {
  classId: string;
  className: string;
  terms: Term[];
  sources: Gradebook[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const currentTerm = terms.find((t) => t.isCurrent) ?? terms[0];

  const [name, setName] = useState(
    currentTerm ? `${className} — ${currentTerm.name}` : className,
  );
  const [termId, setTermId] = useState(currentTerm?.id ?? "");
  const [copyFromId, setCopyFromId] = useState("");
  const [copyAssignments, setCopyAssignments] = useState(true);
  const [shiftDays, setShiftDays] = useState("");
  // Offered on for a class that has a lesson plan, and off for one that has none.
  const [followsPlan, setFollowsPlan] = useState(false);
  useEffect(() => {
    let live = true;
    api<{ work: unknown[] }>(`/classes/${classId}/plan/work`)
      .then((r) => live && setFollowsPlan(r.work.length > 0))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [classId]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const templates = sources.filter((s) => s.isTemplate);
  const previous = sources.filter((s) => !s.isTemplate && s.sectionId !== classId);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await api<{
        gradebook: Gradebook;
        copied: null | { assignmentsCreated: number; categoriesCreated: number };
        synced: null | { created: number };
      }>(
        "/gradebooks",
        {
          method: "POST",
          body: {
            name,
            classId,
            termId: termId || undefined,
            copyFromId: copyFromId || undefined,
            copyAssignments,
            shiftDueDatesByDays: shiftDays === "" ? undefined : Number(shiftDays),
            followsPlan,
          },
        },
      );

      const copied = result.copied;
      toast.show(
        result.synced
          ? `Created, with ${result.synced.created} assignments from the lesson plan.`
          : copied
            ? `Created, preloaded with ${copied.categoriesCreated} categories and ${copied.assignmentsCreated} assignments.`
            : "Gradebook created.",
      );
      onCreated();
      navigate(`/gradebooks/${result.gradebook.id}/setup`);
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="New gradebook"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="new-gradebook" disabled={busy}>
            {busy ? "Creating…" : "Create"}
          </button>
        </>
      }
    >
      <form id="new-gradebook" onSubmit={submit}>
        {error && (
          <div className="notice error" style={{ marginBottom: 14 }}>
            {error}
          </div>
        )}

        <Field label="Name">
          <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
        </Field>

        <Field label="Term">
          <select value={termId} onChange={(e) => setTermId(e.target.value)}>
            <option value="">No term</option>
            {terms.map((term) => (
              <option key={term.id} value={term.id}>
                {term.name}
              </option>
            ))}
          </select>
        </Field>

        <label className="row" style={{ gap: 8, marginBottom: 4, alignItems: "flex-start" }}>
          <input
            type="checkbox"
            style={{ width: "auto", marginTop: 4 }}
            checked={followsPlan}
            onChange={(e) => setFollowsPlan(e.target.checked)}
          />
          <span>
            <strong>Fill it from the lesson plan</strong>
            <span className="small muted" style={{ display: "block" }}>
              Every piece of homework and every test in the plan becomes an assignment out of 100, on the
              day the plan says, and stays in step when the plan changes. Quizzes, participation and
              anything else you add by hand. Without a template it starts with Homework 20%, Tests &amp;
              Quizzes 60%, Class Participation 10% and Semester Final 10% (change them in Set up).
            </span>
          </span>
        </label>

        <Field
          label="Preload from"
          hint="Categories and their weights come across, and the assignments too unless you say otherwise. Marks are never copied."
        >
          <select value={copyFromId} onChange={(e) => setCopyFromId(e.target.value)}>
            <option value="">Start empty</option>
            {templates.length > 0 && (
              <optgroup label="Templates">
                {templates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                    {template.isShared ? " (shared)" : ""}
                  </option>
                ))}
              </optgroup>
            )}
            {previous.length > 0 && (
              <optgroup label="Other gradebooks">
                {previous.map((gradebook) => (
                  <option key={gradebook.id} value={gradebook.id}>
                    {gradebook.name}
                    {gradebook.sectionName ? ` — ${gradebook.sectionName}` : ""}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </Field>

        {copyFromId && (
          <>
            <label className="row small" style={{ gap: 8, marginBottom: 10 }}>
              <input
                type="checkbox"
                style={{ width: "auto" }}
                checked={copyAssignments}
                onChange={(e) => setCopyAssignments(e.target.checked)}
              />
              Bring the assignments across too
            </label>

            {copyAssignments && (
              <Field
                label="Shift due dates by (days)"
                hint="Moves last year's calendar onto this year's. Leave blank to keep the dates as they are."
              >
                <input
                  type="number"
                  value={shiftDays}
                  onChange={(e) => setShiftDays(e.target.value)}
                  placeholder="e.g. 365"
                />
              </Field>
            )}
          </>
        )}
      </form>
    </Dialog>
  );
}
