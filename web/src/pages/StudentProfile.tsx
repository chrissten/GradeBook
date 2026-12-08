import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Dialog, Field, Spinner, errorMessage, useAsync, useToast } from "../components/common";

type Kind = "NOTE" | "STUDENT_CONVERSATION" | "PARENT_CONVERSATION" | "OTHER_CONVERSATION";

interface Note {
  id: string;
  kind: Kind;
  withWhom: string | null;
  body: string;
  noteDate: string;
  authorName: string;
  authorRole: "ADMIN" | "TEACHER";
  mine: boolean;
  canEdit: boolean;
  canDelete: boolean;
  edited: boolean;
  createdAt: string;
  deleted: boolean;
  deletedByName: string | null;
}

interface NotesResponse {
  student: { id: string; name: string; gradeLevel: string | null };
  notes: Note[];
  canAdd: boolean;
}

interface HistoryEvent {
  id: string;
  action: "CREATED" | "EDITED" | "DELETED";
  actorName: string;
  at: string;
  before: { kind?: string; withWhom?: string | null; body?: string; noteDate?: string } | null;
}

const KINDS: { value: Kind; label: string }[] = [
  { value: "NOTE", label: "Note" },
  { value: "PARENT_CONVERSATION", label: "Talked with a parent" },
  { value: "STUDENT_CONVERSATION", label: "Talked with the student" },
  { value: "OTHER_CONVERSATION", label: "Other conversation" },
];
const kindLabel = (kind: string) => KINDS.find((k) => k.value === kind)?.label ?? kind;

const todayLocal = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

const prettyDay = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
};

/// One student, as staff see them: the private notes written about them. (Grades and
/// attendance live in the classes; this page is the place for what doesn't fit a grid.)
export function StudentProfile() {
  const { studentId } = useParams();
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const [showDeleted, setShowDeleted] = useState(false);
  const [historyFor, setHistoryFor] = useState<Note | null>(null);

  const { data, loading, error, refresh } = useAsync(
    () => api<NotesResponse>(`/students/${studentId}/notes${isAdmin && showDeleted ? "?includeDeleted=true" : ""}`),
    [studentId, showDeleted],
  );

  if (loading && !data) return <Spinner />;
  if (error) {
    return (
      <div className="stack">
        <div className="notice error">{error}</div>
        <Link to="/classes">← Back to classes</Link>
      </div>
    );
  }
  if (!data) return null;

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">
            <Link to={isAdmin ? "/people" : "/classes"}>{isAdmin ? "People" : "Classes"}</Link>
          </div>
          <h1>{data.student.name}</h1>
          {data.student.gradeLevel && <div className="small muted">Grade {data.student.gradeLevel}</div>}
        </div>
        {isAdmin && <ApplicationLink studentId={data.student.id} />}
      </div>

      <div className="card">
        <div className="row spread" style={{ marginBottom: 6 }}>
          <h2 style={{ margin: 0 }}>Notes</h2>
          {isAdmin && (
            <label className="row small" style={{ gap: 6 }}>
              <input
                type="checkbox"
                style={{ width: "auto" }}
                checked={showDeleted}
                onChange={(e) => setShowDeleted(e.target.checked)}
              />
              Show removed notes
            </label>
          )}
        </div>
        <p className="small muted">
          Private to school staff. Students and parents never see these, and they are left out of
          every report.{" "}
          {isAdmin
            ? "As an administrator you can read every note."
            : "You always see your own; an administrator decides whether teachers see each other’s."}
        </p>

        {data.canAdd ? (
          <NewNote studentId={data.student.id} onAdded={refresh} />
        ) : (
          <div className="small muted">You can write notes about students in your own classes.</div>
        )}

        <div className="stack" style={{ marginTop: 16, gap: 12 }}>
          {data.notes.length === 0 && <div className="small muted">No notes yet.</div>}
          {data.notes.map((note) => (
            <NoteItem
              key={note.id}
              note={note}
              isAdmin={isAdmin}
              onChanged={refresh}
              onHistory={() => setHistoryFor(note)}
            />
          ))}
        </div>
      </div>

      {historyFor && <HistoryDialog note={historyFor} onClose={() => setHistoryFor(null)} />}
    </div>
  );
}

function NewNote({ studentId, onAdded }: { studentId: string; onAdded: () => void }) {
  const toast = useToast();
  const [kind, setKind] = useState<Kind>("NOTE");
  const [noteDate, setNoteDate] = useState(todayLocal());
  const [withWhom, setWithWhom] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      await api(`/students/${studentId}/notes`, {
        method: "POST",
        body: { kind, noteDate, withWhom: withWhom.trim() || undefined, body },
      });
      setBody("");
      setWithWhom("");
      setKind("NOTE");
      setNoteDate(todayLocal());
      toast.show("Note saved.");
      onAdded();
    } catch (caught) {
      setProblem(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack" style={{ gap: 10 }}>
      {problem && <div className="notice error">{problem}</div>}
      <div className="fields">
        <Field label="Type">
          <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Date it happened">
          <input type="date" required value={noteDate} onChange={(e) => setNoteDate(e.target.value)} />
        </Field>
        {kind !== "NOTE" && (
          <Field label="Who with" hint="e.g. Mrs Ward (mother)">
            <input value={withWhom} maxLength={200} onChange={(e) => setWithWhom(e.target.value)} />
          </Field>
        )}
      </div>
      <Field label="What was said or noticed">
        <textarea
          rows={4}
          required
          maxLength={10000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          style={{ width: "100%" }}
        />
      </Field>
      <div>
        <button type="submit" disabled={busy || !body.trim()}>
          {busy ? "Saving…" : "Save note"}
        </button>
      </div>
    </form>
  );
}

function NoteItem({
  note,
  isAdmin,
  onChanged,
  onHistory,
}: {
  note: Note;
  isAdmin: boolean;
  onChanged: () => void;
  onHistory: () => void;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState<Kind>(note.kind);
  const [noteDate, setNoteDate] = useState(note.noteDate);
  const [withWhom, setWithWhom] = useState(note.withWhom ?? "");
  const [body, setBody] = useState(note.body);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      await api(`/notes/${note.id}`, { method: "PATCH", body: { kind, noteDate, withWhom: withWhom.trim() || null, body } });
      setEditing(false);
      toast.show("Note updated.");
      onChanged();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    const own = note.mine ? "" : ` It was written by ${note.authorName}.`;
    if (!window.confirm(`Remove this note?${own} An administrator can still see that it existed.`)) return;
    setBusy(true);
    try {
      await api(`/notes/${note.id}`, { method: "DELETE" });
      toast.show("Note removed.");
      onChanged();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      style={{
        border: "1px solid var(--border)",
        borderRadius: "var(--radius)",
        padding: 12,
        opacity: note.deleted ? 0.6 : 1,
        background: note.deleted ? "transparent" : undefined,
      }}
    >
      <div className="row spread" style={{ flexWrap: "wrap", gap: 6 }}>
        <div className="small">
          <b>{prettyDay(note.noteDate)}</b> · <span className="chip">{kindLabel(note.kind)}</span>
          {note.withWhom && <> · with {note.withWhom}</>}
        </div>
        <div className="small muted">
          {note.mine ? "You" : note.authorName}
          {!note.mine && note.authorRole === "ADMIN" ? " (administrator)" : ""}
          {note.edited ? " · edited" : ""}
        </div>
      </div>

      {editing ? (
        <div className="stack" style={{ marginTop: 8, gap: 8 }}>
          <div className="fields">
            <Field label="Type">
              <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
                {KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Date">
              <input type="date" value={noteDate} onChange={(e) => setNoteDate(e.target.value)} />
            </Field>
            <Field label="Who with">
              <input value={withWhom} maxLength={200} onChange={(e) => setWithWhom(e.target.value)} />
            </Field>
          </div>
          <textarea rows={4} value={body} maxLength={10000} onChange={(e) => setBody(e.target.value)} style={{ width: "100%" }} />
          <div className="row" style={{ gap: 8 }}>
            <button onClick={save} disabled={busy || !body.trim()}>
              Save
            </button>
            <button className="secondary" onClick={() => setEditing(false)} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <p style={{ margin: "8px 0 0", whiteSpace: "pre-wrap" }}>{note.body}</p>
      )}

      {note.deleted && (
        <div className="small" style={{ marginTop: 8, color: "var(--missing)" }}>
          Removed{note.deletedByName ? ` by ${note.deletedByName}` : ""}. Only administrators can see this.
        </div>
      )}

      {!editing && (
        <div className="row" style={{ gap: 8, marginTop: 8 }}>
          {note.canEdit && (
            <button className="ghost small" onClick={() => setEditing(true)} disabled={busy}>
              Edit
            </button>
          )}
          {note.canDelete && (
            <button className="ghost small" onClick={remove} disabled={busy}>
              Remove
            </button>
          )}
          {isAdmin && (
            <button className="ghost small" onClick={onHistory}>
              History
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function HistoryDialog({ note, onClose }: { note: Note; onClose: () => void }) {
  const { data, loading, error } = useAsync(
    () => api<{ events: HistoryEvent[] }>(`/notes/${note.id}/history`),
    [note.id],
  );

  return (
    <Dialog title="Note history" onClose={onClose} footer={<button onClick={onClose}>Close</button>}>
      {loading && <Spinner />}
      {error && <div className="notice error">{error}</div>}
      <div className="stack" style={{ gap: 12 }}>
        {data?.events.map((event) => (
          <div key={event.id} className="small">
            <b>
              {event.action === "CREATED" ? "Written" : event.action === "EDITED" ? "Edited" : "Removed"}
            </b>{" "}
            by {event.actorName} · {new Date(event.at).toLocaleString()}
            {event.before && (
              <div className="muted" style={{ marginTop: 4, whiteSpace: "pre-wrap" }}>
                {event.action === "EDITED" ? "Before: " : "It said: "}
                {event.before.body}
                {event.before.kind && event.before.kind !== note.kind ? ` (${kindLabel(event.before.kind)})` : ""}
              </div>
            )}
          </div>
        ))}
      </div>
    </Dialog>
  );
}

/// The admissions application this student came in through, if they did: the office's way back to
/// the documents the family sent (the application links here too).
function ApplicationLink({ studentId }: { studentId: string }) {
  const { data } = useAsync(
    () => api<{ applications: { id: string }[] }>(`/admissions?studentId=${studentId}`),
    [studentId],
  );
  const application = data?.applications[0];
  if (!application) return null;
  return (
    <Link className="btn secondary" to={`/admissions/${application.id}`}>
      Admissions application
    </Link>
  );
}
