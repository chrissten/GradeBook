import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, download } from "../api/client";
import {
  DOCUMENT_LABELS,
  STATUS_LABELS,
  humanSize,
  type ApplicationStatus,
  type ApplicationSummary,
  type StaffApplication,
} from "../api/admissions";
import { ChildFacts, ParentFacts } from "../components/ApplicationFacts";
import { Dialog, Field, Spinner, errorMessage, useAsync, useToast } from "../components/common";

/* The admissions office: every application, and one application at a time. Administrators only.
   An application moves New -> Reviewing -> Accepted / Waitlisted / Declined, and an accepted child
   is enrolled from here, which makes their student record and their parents' accounts. */

const GROUPS: { key: string; label: string; statuses: ApplicationStatus[] }[] = [
  { key: "review", label: "To review", statuses: ["SUBMITTED", "REVIEWING"] },
  { key: "accepted", label: "Accepted", statuses: ["ACCEPTED"] },
  { key: "waitlisted", label: "Waitlisted", statuses: ["WAITLISTED"] },
  { key: "drafts", label: "Being filled in", statuses: ["DRAFT"] },
  { key: "closed", label: "Enrolled & closed", statuses: ["ENROLLED", "DECLINED", "WITHDRAWN"] },
  { key: "all", label: "All", statuses: [] },
];

const shortDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—";

export function StatusChip({ status }: { status: ApplicationStatus }) {
  return <span className={`chip status-${status.toLowerCase()}`}>{STATUS_LABELS[status]}</span>;
}

export function Admissions() {
  const navigate = useNavigate();
  const toast = useToast();
  const [group, setGroup] = useState("review");
  const { data, loading, error } = useAsync(() => api<{ applications: ApplicationSummary[] }>("/admissions"), []);

  if (loading) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;
  if (!data) return null;

  const current = GROUPS.find((g) => g.key === group)!;
  const shown = data.applications.filter((a) => current.statuses.length === 0 || current.statuses.includes(a.status));
  const count = (g: (typeof GROUPS)[number]) =>
    data.applications.filter((a) => g.statuses.length === 0 || g.statuses.includes(a.status)).length;
  const publicLink = `${window.location.origin}/apply`;

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">School setup</div>
          <h1>Admissions</h1>
        </div>
        <div className="row wrap">
          <button
            className="secondary"
            onClick={() => {
              void navigator.clipboard?.writeText(publicLink);
              toast.show("Link to the application page copied.");
            }}
          >
            Copy the application link
          </button>
          <a className="btn secondary" href="/apply" target="_blank" rel="noreferrer">
            Open the application page
          </a>
        </div>
      </div>

      <div className="alphabet">
        {GROUPS.map((g) => (
          <button key={g.key} className={`alpha ${group === g.key ? "active" : ""}`} onClick={() => setGroup(g.key)}>
            {g.label} ({count(g)})
          </button>
        ))}
      </div>

      <div className="card">
        {shown.length === 0 ? (
          <div className="empty">
            {data.applications.length === 0
              ? `No applications yet. Families apply at ${publicLink}.`
              : "Nothing here."}
          </div>
        ) : (
          <table className="list">
            <thead>
              <tr>
                <th>Student</th>
                <th>Grade</th>
                <th>Parents</th>
                <th className="num">Documents</th>
                <th>Submitted</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((a) => (
                <tr key={a.id} className="clickable" onClick={() => navigate(`/admissions/${a.id}`)}>
                  <td>
                    <Link to={`/admissions/${a.id}`} onClick={(e) => e.stopPropagation()}>
                      <strong>{a.studentName}</strong>
                    </Link>
                  </td>
                  <td>
                    {a.gradeApplying ?? "—"}
                    {a.schoolYear && <div className="small muted">{a.schoolYear}</div>}
                  </td>
                  <td>
                    {a.parents || "—"}
                    <div className="small muted">{a.contactEmail}</div>
                  </td>
                  <td className="num">{a.documentCount}</td>
                  <td>{a.submittedAt ? shortDate(a.submittedAt) : <span className="muted">Started {shortDate(a.createdAt)}</span>}</td>
                  <td>
                    <StatusChip status={a.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

interface EnrollResult {
  studentId: string;
  accounts: { name: string; username: string; email: string; temporaryPassword: string | null }[];
  skipped: string[];
}

export function AdmissionDetail() {
  const { applicationId } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { data: app, loading, error, refresh } = useAsync(
    () => api<StaffApplication>(`/admissions/${applicationId}`),
    [applicationId],
  );
  const [notes, setNotes] = useState<string | null>(null);
  const [sendingBack, setSendingBack] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [enrolled, setEnrolled] = useState<EnrollResult | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (loading) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;
  if (!app) return null;

  const name = `${app.preferredName || app.firstName} ${app.lastName}`.trim() || "(no name yet)";

  async function patch(body: Record<string, unknown>, done: string) {
    setBusy(true);
    try {
      await api(`/admissions/${applicationId}`, { method: "PATCH", body });
      toast.show(done);
      refresh();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    } finally {
      setBusy(false);
    }
  }

  async function enroll() {
    setBusy(true);
    try {
      setEnrolled(await api<EnrollResult>(`/admissions/${applicationId}/enroll`, { method: "POST" }));
      refresh();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    try {
      await api(`/admissions/${applicationId}`, { method: "DELETE" });
      toast.show("Application deleted.");
      navigate("/admissions");
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  const move = (status: ApplicationStatus, label: string) => (
    <button
      className={app.status === status ? "" : "secondary"}
      disabled={busy || app.status === status}
      onClick={() => void patch({ status }, `Marked ${STATUS_LABELS[status].toLowerCase()}.`)}
    >
      {label}
    </button>
  );

  const decided = ["ACCEPTED", "WAITLISTED", "DECLINED"].includes(app.status);

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">
            <Link to="/admissions">Admissions</Link>
          </div>
          <h1 className="row" style={{ gap: 12 }}>
            {name} <StatusChip status={app.status} />
          </h1>
          <div className="muted small">
            {app.gradeApplying ? `Grade ${app.gradeApplying}` : "Grade not given"}
            {app.schoolYear ? `, ${app.schoolYear}` : ""} ·{" "}
            {app.submittedAt ? `submitted ${shortDate(app.submittedAt)}` : `started ${shortDate(app.createdAt)}, not submitted`}
            {decided && app.decidedBy && ` · decided by ${app.decidedBy} on ${shortDate(app.decidedAt)}`}
          </div>
        </div>
        {app.studentId && (
          <Link className="btn" to={`/students/${app.studentId}`}>
            Open the student's profile
          </Link>
        )}
      </div>

      {app.status !== "ENROLLED" && (
        <div className="card">
          <h2>Decision</h2>
          {app.status === "DRAFT" ? (
            <p className="muted small">
              The family is still filling this in{app.familyMessage ? " (sent back to them with a message)" : ""}. It comes to
              “To review” when they submit it.
              {app.missing.length > 0 && ` Still missing: ${app.missing.join("; ")}.`}
            </p>
          ) : null}
          <div className="row wrap">
            {move("REVIEWING", "Reviewing")}
            {move("ACCEPTED", "Accept")}
            {move("WAITLISTED", "Waitlist")}
            {move("DECLINED", "Decline")}
            {move("WITHDRAWN", "Withdrawn")}
            {app.status !== "DRAFT" && (
              <button className="secondary" disabled={busy} onClick={() => setSendingBack(true)}>
                Send back to the family…
              </button>
            )}
          </div>
          {app.status === "ACCEPTED" && (
            <div className="notice info" style={{ marginTop: 14 }}>
              <div className="row spread wrap">
                <span>
                  Enrolling makes {name} a student and gives each parent with an email an account (or links the account they
                  already have).
                </span>
                <button disabled={busy} onClick={() => void enroll()}>
                  Enroll {app.preferredName || app.firstName}
                </button>
              </div>
            </div>
          )}
          <p className="muted small" style={{ marginBottom: 0 }}>
            The family never sees the decision on their page; tell them yourself.
          </p>
        </div>
      )}

      <div className="card">
        <h2>Office notes</h2>
        <p className="muted small">For the admissions office only. The family never sees these.</p>
        <textarea
          rows={4}
          value={notes ?? app.reviewNotes ?? ""}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Interview notes, follow-ups, who has seen it…"
        />
        <div className="row" style={{ marginTop: 10 }}>
          <button
            disabled={busy || notes === null || notes === (app.reviewNotes ?? "")}
            onClick={() => void patch({ reviewNotes: notes }, "Notes saved.").then(() => setNotes(null))}
          >
            Save notes
          </button>
        </div>
      </div>

      <div className="card">
        <h2>Supporting documents</h2>
        {app.documents.length === 0 ? (
          <div className="empty">None uploaded.</div>
        ) : (
          <table className="list">
            <tbody>
              {app.documents.map((d) => (
                <tr key={d.id}>
                  <td>
                    <strong>{DOCUMENT_LABELS[d.kind] ?? d.kind}</strong>
                    {d.addedAfterSubmit && (
                      <span className="chip handed-in" style={{ marginLeft: 8 }}>
                        Added after submitting
                      </span>
                    )}
                    {d.description && <div className="small">{d.description}</div>}
                    <div className="small muted wrap-anywhere">
                      {d.fileName} · {humanSize(d.sizeBytes)} · {shortDate(d.createdAt)}
                    </div>
                  </td>
                  <td style={{ textAlign: "right" }}>
                    <button
                      className="secondary small"
                      onClick={() =>
                        download(`/admissions/${app.id}/documents/${d.id}`, d.fileName).catch((caught) =>
                          toast.show(errorMessage(caught), "bad"),
                        )
                      }
                    >
                      Download
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <ChildFacts app={app} />
        <h3>Parents and guardians</h3>
        <div className="parent-cards">
          {app.parents.map((p) => (
            <ParentFacts key={p.id} parent={p} />
          ))}
        </div>
        <p className="muted small" style={{ marginBottom: 0 }}>
          Application started by {app.contactEmail}. Their link is emailed to that address.
        </p>
      </div>

      {app.status !== "ENROLLED" && (
        <div className="row">
          <button className="ghost small" onClick={() => setConfirmDelete(true)}>
            Delete this application…
          </button>
        </div>
      )}

      {sendingBack && (
        <Dialog
          title="Send back to the family"
          onClose={() => setSendingBack(false)}
          footer={
            <>
              <button className="secondary" onClick={() => setSendingBack(false)}>
                Cancel
              </button>
              <button
                disabled={busy || !message.trim()}
                onClick={() =>
                  void patch({ status: "DRAFT", familyMessage: message }, "Sent back. The family has been emailed a new link.").then(
                    () => {
                      setSendingBack(false);
                      setMessage("");
                    },
                  )
                }
              >
                Send it back
              </button>
            </>
          }
        >
          <p className="small">
            The application goes back to being a draft the family can change and submit again. They are emailed a new link
            with your message, and see the message at the top of the page.
          </p>
          <Field label="What should they change or add?">
            <textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} autoFocus />
          </Field>
        </Dialog>
      )}

      {confirmDelete && (
        <Dialog
          title="Delete this application?"
          onClose={() => setConfirmDelete(false)}
          footer={
            <>
              <button className="secondary" onClick={() => setConfirmDelete(false)}>
                Cancel
              </button>
              <button className="danger" onClick={() => void remove()}>
                Delete for good
              </button>
            </>
          }
        >
          <p>
            This deletes {name}'s application and its {app.documents.length} document{app.documents.length === 1 ? "" : "s"}. It
            cannot be undone. To keep the record of a family that pulled out, mark it Withdrawn instead.
          </p>
        </Dialog>
      )}

      {enrolled && (
        <Dialog
          title={`${name} is enrolled`}
          onClose={() => setEnrolled(null)}
          footer={
            <>
              <button className="secondary" onClick={() => setEnrolled(null)}>
                Close
              </button>
              <Link className="btn" to={`/students/${enrolled.studentId}`}>
                Open the student's profile
              </Link>
            </>
          }
        >
          <p className="small">
            {name} is now a student. Put them in their classes from each class's roster. Parent accounts:
          </p>
          <table className="list">
            <tbody>
              {enrolled.accounts.map((a) => (
                <tr key={a.username}>
                  <td>
                    <strong>{a.name}</strong>
                    <div className="small muted">{a.email}</div>
                  </td>
                  <td>
                    {a.temporaryPassword ? (
                      <>
                        Login ID <code>{a.username}</code>
                        <div className="small">
                          One-time password <code>{a.temporaryPassword}</code>
                        </div>
                      </>
                    ) : (
                      <span className="small muted">Already had an account ({a.username}); linked to it.</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {enrolled.accounts.some((a) => a.temporaryPassword) && (
            <div className="notice warn" style={{ marginTop: 12 }}>
              The one-time passwords are shown only now. Give them to the parents; each picks their own at first sign-in.
              People can issue a new one later.
            </div>
          )}
          {enrolled.skipped.length > 0 && (
            <p className="small muted">No account for: {enrolled.skipped.join("; ")}.</p>
          )}
        </Dialog>
      )}
    </div>
  );
}
