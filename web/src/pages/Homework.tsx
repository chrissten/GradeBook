import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { Dialog, Empty, Field, Spinner, errorMessage, useAsync, useToast } from "../components/common";

interface HomeworkFile {
  name: string;
  size: number;
  contentType: string;
}

interface Submission {
  id: string;
  classId: string;
  className: string;
  assignmentId: string | null;
  /// The assignment's ID as it was when the work was handed in.
  assignmentCode: string | null;
  /// What the student typed (or the class-list name, when a teacher filed it).
  studentName: string;
  /// Whether the work belongs to a child in the class: the typed name matched exactly, or a
  /// teacher attached it afterwards.
  studentMatched: boolean;
  studentId: string | null;
  /// That child's name as the class list has it.
  enrolledName: string | null;
  assignment: string | null;
  note: string | null;
  files: HomeworkFile[];
  createdAt: string;
  completedAt: string | null;
}

interface HomeworkResponse {
  classes: { id: string; name: string }[];
  assignment: { id: string; name: string; code: string | null } | null;
  submissions: Submission[];
  hasMore: boolean;
  openCount: number;
  completedCount: number;
}

/// Names compared the way the dropbox matches them: case, spacing and punctuation aside.
const sameName = (a: string, b: string) => {
  const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  return key(a) === key(b);
};

function humanSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/// Everything students have handed in through the public dropbox page, for the
/// classes this teacher teaches. Files are never linked directly: each click asks
/// the API for a link that lives a few minutes, so homework stays viewable for as
/// long as the teacher can sign in.
///
/// A teacher ticks a submission "completed" once it is dealt with, and it leaves the
/// default view. Nothing is deleted: "Show completed" brings it all back.
export function Homework() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const classId = params.get("classId") ?? "";
  const assignmentId = params.get("assignmentId") ?? "";
  const studentId = params.get("studentId") ?? "";
  const showAll = params.get("show") === "all";
  const [version, setVersion] = useState(0);
  const [handingIn, setHandingIn] = useState(false);

  function setParam(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next, { replace: true });
  }

  const { data, loading, error } = useAsync(() => {
    const query = new URLSearchParams();
    if (classId) query.set("classId", classId);
    if (assignmentId) query.set("assignmentId", assignmentId);
    if (studentId) query.set("studentId", studentId);
    if (showAll) query.set("show", "all");
    const text = query.toString();
    return api<HomeworkResponse>(`/homework${text ? `?${text}` : ""}`);
  }, [classId, assignmentId, studentId, showAll, version]);

  async function open(submission: Submission, index: number, download: boolean) {
    // Opened before the request so a phone's pop-up blocker sees a click, not a
    // tab that appears later on its own.
    const tab = download ? null : window.open("", "_blank");
    try {
      const { url } = await api<{ url: string }>(
        `/homework/${submission.id}/files/${index}/link${download ? "?download=true" : ""}`,
      );
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else {
        const link = document.createElement("a");
        link.href = url;
        link.click();
      }
    } catch (caught) {
      tab?.close();
      toast.show(errorMessage(caught), "bad");
    }
  }

  // The class lists, fetched the first time a teacher attaches work to a student.
  const [rosters, setRosters] = useState<Map<string, { id: string; name: string }[]> | null>(null);
  const [attaching, setAttaching] = useState<string | null>(null);

  async function startAttach(submission: Submission) {
    setAttaching(submission.id);
    if (rosters) return;
    try {
      const options = await api<UploadOptions>("/homework/upload-options");
      setRosters(new Map(options.classes.map((c) => [c.id, c.students])));
    } catch (caught) {
      setAttaching(null);
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function attach(submission: Submission, studentId: string) {
    try {
      await api(`/homework/${submission.id}`, { method: "PATCH", body: { studentId } });
      setAttaching(null);
      setVersion((v) => v + 1);
      const name = rosters?.get(submission.classId)?.find((s) => s.id === studentId)?.name;
      toast.show(name ? `Attached to ${name}.` : "Attached.");
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function complete(submission: Submission, completed: boolean) {
    try {
      await api(`/homework/${submission.id}`, { method: "PATCH", body: { completed } });
      setVersion((v) => v + 1);
      toast.show(completed ? "Marked completed." : "Back in your list.");
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function remove(submission: Submission) {
    const what = `${submission.studentName}'s homework for ${submission.className}${
      submission.assignment ? ` (${submission.assignment})` : ""
    }`;
    if (
      !confirm(
        `Delete ${what}?

Its files are removed too, and this cannot be undone. ` +
          `If you are only finished with it, tick Completed instead.`,
      )
    ) {
      return;
    }
    try {
      await api(`/homework/${submission.id}`, { method: "DELETE" });
      setVersion((v) => v + 1);
      toast.show("Deleted.");
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  if (loading && !data) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;

  const submissions = data?.submissions ?? [];
  const classes = data?.classes ?? [];
  const open_ = data?.openCount ?? 0;
  const done = data?.completedCount ?? 0;

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">Homework</div>
          <h1>
            {open_} to review
            {done > 0 && <span className="muted small"> · {done} completed</span>}
          </h1>
          <div className="small muted">
            Work students handed in through the homework dropbox, newest first. You are also
            emailed each time something arrives. Tick <strong>Completed</strong> once you have
            dealt with something to take it off this list. Scanned paper work, or a child with no
            email of their own: <strong>Hand in for a student</strong>.
          </div>
        </div>
        <div className="row" style={{ flexWrap: "wrap" }}>
          <button onClick={() => setHandingIn(true)}>Hand in for a student</button>
          {classes.length > 1 && (
            <>
              <label style={{ margin: 0 }}>Class</label>
              <select
                style={{ width: 220 }}
                value={classId}
                onChange={(e) => setParam("classId", e.target.value)}
              >
                <option value="">All my classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </>
          )}
          <label className="row small" style={{ gap: 6, margin: 0 }}>
            <input
              type="checkbox"
              style={{ width: "auto" }}
              checked={showAll}
              onChange={(e) => setParam("show", e.target.checked ? "all" : "")}
            />
            Show completed
          </label>
        </div>
      </div>

      {handingIn && (
        <HandInDialog
          classId={classId}
          onClose={() => setHandingIn(false)}
          onFiled={() => setVersion((v) => v + 1)}
        />
      )}

      {(assignmentId || studentId) && (
        <div className="notice">
          Showing only{" "}
          {studentId && (
            <>
              <strong>{submissions[0]?.enrolledName ?? "one student"}</strong>'s work
              {assignmentId ? " on " : ""}
            </>
          )}
          {assignmentId && <strong>{data?.assignment?.name ?? "one assignment"}</strong>}.{" "}
          <button
            className="ghost small"
            onClick={() => {
              const next = new URLSearchParams(params);
              next.delete("assignmentId");
              next.delete("studentId");
              setParams(next, { replace: true });
            }}
          >
            Show everything
          </button>
        </div>
      )}

      {submissions.length === 0 ? (
        <div className="card">
          <Empty title={!showAll && done > 0 ? "All caught up" : "No homework yet"}>
            {!showAll && done > 0 ? (
              <>
                Everything is marked completed.{" "}
                <button className="ghost small" onClick={() => setParam("show", "all")}>
                  Show completed
                </button>
              </>
            ) : (
              <>
                When a student hands work in at <strong>/dropbox</strong> for one of your classes,
                it appears here.
              </>
            )}
          </Empty>
        </div>
      ) : (
        <div className="card">
          <table className="list">
            <thead>
              <tr>
                <th>Completed</th>
                <th>Handed in</th>
                <th>Student</th>
                <th>Class / assignment</th>
                <th>Files</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {submissions.map((submission) => (
                <tr key={submission.id} style={submission.completedAt ? { opacity: 0.6 } : undefined}>
                  <td>
                    <input
                      type="checkbox"
                      style={{ width: "auto" }}
                      checked={submission.completedAt !== null}
                      aria-label={`Completed: ${submission.studentName}, ${submission.className}`}
                      title={
                        submission.completedAt
                          ? `Completed ${new Date(submission.completedAt).toLocaleDateString()}`
                          : "Tick when you have dealt with this"
                      }
                      onChange={(e) => complete(submission, e.target.checked)}
                    />
                  </td>
                  <td className="muted" style={{ whiteSpace: "nowrap" }}>
                    {new Date(submission.createdAt).toLocaleDateString()}
                    <div className="small">
                      {new Date(submission.createdAt).toLocaleTimeString([], {
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </div>
                  </td>
                  <td>
                    {submission.enrolledName ?? submission.studentName}
                    {submission.enrolledName && !sameName(submission.enrolledName, submission.studentName) && (
                      <div className="small muted">typed “{submission.studentName}”</div>
                    )}
                    {!submission.studentMatched && (
                      <div
                        className="small"
                        style={{ color: "var(--error, #b42318)" }}
                        title="Names are typed on a public page and must match the class list exactly (capitals and spacing aside)."
                      >
                        Not on the class list
                      </div>
                    )}
                    {attaching === submission.id ? (
                      <div className="row" style={{ gap: 6, marginTop: 4 }}>
                        {rosters === null ? (
                          <span className="small muted">Loading…</span>
                        ) : (rosters.get(submission.classId) ?? []).length === 0 ? (
                          <span className="small muted">No class list to choose from.</span>
                        ) : (
                          <select
                            autoFocus
                            style={{ width: "auto", minWidth: 0 }}
                            aria-label={`Attach ${submission.studentName}'s work to`}
                            value={submission.studentId ?? ""}
                            onChange={(e) => e.target.value && attach(submission, e.target.value)}
                          >
                            <option value="">Choose a student…</option>
                            {rosters.get(submission.classId)!.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                          </select>
                        )}
                        <button className="ghost small" onClick={() => setAttaching(null)}>
                          Cancel
                        </button>
                      </div>
                    ) : (
                      // An exact match is certain; a typed name that matched nobody, or one a teacher
                      // attached by hand, can be (re)attached to the right child.
                      (!submission.studentMatched ||
                        (submission.enrolledName && !sameName(submission.enrolledName, submission.studentName))) && (
                        <button
                          className="ghost small"
                          style={{ paddingLeft: 0, textDecoration: "underline" }}
                          onClick={() => startAttach(submission)}
                        >
                          {submission.studentMatched ? "Change student" : "Attach to a student"}
                        </button>
                      )
                    )}
                  </td>
                  <td>
                    {submission.className}
                    {submission.assignment && (
                      <div className="small muted">{submission.assignment}</div>
                    )}
                    {submission.assignmentCode && (
                      <div
                        className="small muted"
                        style={{ fontFamily: "ui-monospace, monospace", overflowWrap: "anywhere" }}
                      >
                        {submission.assignmentCode}
                      </div>
                    )}
                    {submission.note && (
                      <div className="small muted" style={{ whiteSpace: "pre-wrap" }}>
                        “{submission.note}”
                      </div>
                    )}
                  </td>
                  <td>
                    {submission.files.map((file, index) => (
                      <div className="row" style={{ gap: 8 }} key={index}>
                        {/* Long names with no spaces (Name_-_2627_Phys_….pdf) must wrap, or they push
                            the table out past the card. */}
                        <button
                          className="ghost small"
                          style={{
                            textDecoration: "underline",
                            whiteSpace: "normal",
                            overflowWrap: "anywhere",
                            textAlign: "left",
                            minWidth: 0,
                          }}
                          onClick={() => open(submission, index, false)}
                        >
                          {file.name}
                        </button>
                        <span className="small muted" style={{ whiteSpace: "nowrap" }}>
                          {humanSize(file.size)}
                        </span>
                        <button
                          className="ghost small"
                          aria-label={`Download ${file.name}`}
                          onClick={() => open(submission, index, true)}
                        >
                          Download
                        </button>
                      </div>
                    ))}
                  </td>
                  <td>
                    <button
                      className="ghost small"
                      style={{ color: "var(--error, #b42318)" }}
                      aria-label={`Delete ${submission.studentName}'s submission`}
                      onClick={() => remove(submission)}
                    >
                      Delete
                    </button>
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

interface UploadOptions {
  classes: {
    id: string;
    name: string;
    assignments: { id: string; name: string; code: string | null; dueOn: string | null }[];
    students: { id: string; name: string }[];
    /// student id -> ids of the assignments already handed in or marked for them
    recorded: Record<string, string[]>;
  }[];
  limits: { files: number; fileBytes: number; extensions: string[] };
}

/// A teacher hands work in for a student: scanned paper, or a child with no email of their own.
/// The student is picked from the class list, so there is no name to mistype, and the scans are
/// filed under the assignment's ID exactly like work from the public page. The dialog closes once
/// the work is filed.
function HandInDialog({
  classId: startClass,
  onClose,
  onFiled,
}: {
  classId: string;
  onClose: () => void;
  onFiled: () => void;
}) {
  const toast = useToast();
  const options = useAsync(() => api<UploadOptions>("/homework/upload-options"), []);
  const [classId, setClassId] = useState(startClass);
  const [assignmentId, setAssignmentId] = useState("");
  const [studentId, setStudentId] = useState("");
  const [note, setNote] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const classes = options.data?.classes ?? [];
  const limits = options.data?.limits;
  const chosen = classes.find((c) => c.id === classId) ?? (classes.length === 1 ? classes[0] : undefined);
  const effectiveClass = chosen?.id ?? "";
  // What this student has already done in this class: those assignments show green.
  const done = new Set(chosen?.recorded[studentId] ?? []);
  const alreadyDone = assignmentId !== "" && done.has(assignmentId);

  function addFiles(picked: FileList | null) {
    if (!picked) return;
    setError(null);
    const next = [...files];
    for (const file of Array.from(picked)) {
      const ext = (file.name.match(/\.[^.]+$/) ?? [""])[0].toLowerCase();
      if (limits && !limits.extensions.includes(ext)) {
        setError(`"${file.name}" is not a type we accept. Use a photo, PDF or document.`);
        continue;
      }
      if (limits && file.size > limits.fileBytes) {
        setError(`"${file.name}" is larger than ${humanSize(limits.fileBytes)}.`);
        continue;
      }
      if (limits && next.length >= limits.files) {
        setError(`At most ${limits.files} files at once.`);
        break;
      }
      next.push(file);
    }
    setFiles(next);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      body.append("classId", effectiveClass);
      body.append("assignmentId", assignmentId);
      body.append("studentId", studentId);
      if (note.trim()) body.append("note", note.trim());
      for (const file of files) body.append("files", file, file.name);
      await api("/homework/uploads", { formData: body });
      const who = chosen?.students.find((s) => s.id === studentId)?.name ?? "the student";
      toast.show(`Handed in ${files.length} file${files.length === 1 ? "" : "s"} for ${who}.`);
      onFiled();
      onClose();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  const ready = !!effectiveClass && !!assignmentId && !!studentId && files.length > 0 && !busy;

  return (
    <Dialog
      title="Hand in for a student"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" type="button" onClick={onClose}>
            Done
          </button>
          <button type="submit" form="hand-in-form" disabled={!ready}>
            {busy ? "Sending…" : "File it"}
          </button>
        </>
      }
    >
      <form id="hand-in-form" onSubmit={submit}>
        {options.loading && <Spinner />}
        {options.error && <div className="notice error">{options.error}</div>}
        {error && (
          <div className="notice error" style={{ marginBottom: 12 }}>
            {error}
          </div>
        )}
        {!options.loading && classes.length === 0 && (
          <div className="small muted">You do not teach any classes yet.</div>
        )}
        {classes.length > 0 && (
          <>
            <Field label="Class">
              <select
                value={effectiveClass}
                onChange={(e) => {
                  setClassId(e.target.value);
                  setAssignmentId("");
                  setStudentId("");
                }}
              >
                <option value="">Choose a class…</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Student">
              <select value={studentId} onChange={(e) => setStudentId(e.target.value)} disabled={!chosen}>
                <option value="">{chosen && chosen.students.length === 0 ? "No students enrolled yet" : "Choose a student…"}</option>
                {chosen?.students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Assignment"
              hint={
                studentId
                  ? "Green with a tick: already handed in or marked for this student. The rest are still unrecorded."
                  : "Choose a student to see which of these they have already handed in or had marked. Filed under its ID, so the scans sit with the rest of that assignment."
              }
            >
              <select value={assignmentId} onChange={(e) => setAssignmentId(e.target.value)} disabled={!chosen}>
                <option value="">{chosen && chosen.assignments.length === 0 ? "No assignments in this class" : "Choose an assignment…"}</option>
                {chosen?.assignments.map((a) => (
                  <option
                    key={a.id}
                    value={a.id}
                    style={done.has(a.id) ? { backgroundColor: "#d7f0dc", color: "#14532d" } : undefined}
                  >
                    {done.has(a.id) ? "✓ " : ""}
                    {a.name}
                    {a.dueOn ? ` (due ${a.dueOn.slice(5, 10).replace("-", "/")})` : ""}
                  </option>
                ))}
              </select>
            </Field>
            {alreadyDone && (
              <div className="notice" style={{ marginBottom: 12 }}>
                This one is already handed in or marked for {chosen?.students.find((s) => s.id === studentId)?.name}. Filing again
                adds another copy of their work.
              </div>
            )}
            <Field
              label="Scans or photos"
              hint={limits ? `Up to ${limits.files} files, ${humanSize(limits.fileBytes)} each. PDFs, photos and documents.` : undefined}
            >
              <input
                type="file"
                multiple
                accept={limits ? `${limits.extensions.join(",")},image/*` : undefined}
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </Field>
            {files.map((file, index) => (
              <div className="row small" key={`${file.name}-${index}`} style={{ gap: 8 }}>
                <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{file.name}</span>
                <span className="muted">{humanSize(file.size)}</span>
                <button
                  type="button"
                  className="ghost small"
                  aria-label={`Remove ${file.name}`}
                  onClick={() => setFiles(files.filter((_, i) => i !== index))}
                >
                  Remove
                </button>
              </div>
            ))}
            <Field label="Note (optional)">
              <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
            </Field>
          </>
        )}
      </form>
    </Dialog>
  );
}
