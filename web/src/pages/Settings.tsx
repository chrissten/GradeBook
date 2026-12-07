import { useState } from "react";
import { api } from "../api/client";
import type { GradeCode, Notification, NotificationPreferences, Term } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { accessFor } from "../auth/roles";
import { Dialog, Field, Spinner, errorMessage, useAsync, useToast } from "../components/common";

const TREATMENTS: { value: GradeCode["treatment"]; label: string; note: string }[] = [
  { value: "ZERO", label: "Counts as zero", note: "They were there and it never arrived." },
  { value: "EXCLUDED", label: "Left out of the average", note: "Excused, or absent and not yet made up." },
  {
    value: "PENDING",
    label: "Left out, and chased",
    note: "Out of the average and into the pending queue and the digests.",
  },
];

export function Settings() {
  const { user } = useAuth();
  const toast = useToast();
  const isAdmin = user?.role === "ADMIN";
  const isStaff = isAdmin || user?.role === "TEACHER";
  const { hasChildren, isStudent } = accessFor(user);
  const [adding, setAdding] = useState(false);
  const [addingTerm, setAddingTerm] = useState(false);
  // The result of a "send me one now" click. It stays on the card until the next
  // click, because a toast that lasts four seconds is easy to miss.
  const [sendNote, setSendNote] = useState<{ tone: "info" | "error"; text: string } | null>(null);

  const { data, loading, error, reload, refresh } = useAsync(async () => {
    const [prefs, codes, notifications, terms] = await Promise.all([
      api<NotificationPreferences>("/notification-preferences"),
      api<{ codes: GradeCode[]; latePenaltyPercent: number }>("/codes?includeInactive=true"),
      api<{ notifications: Notification[]; unread: number }>("/notifications"),
      api<{ terms: Term[] }>("/terms"),
    ]);
    return {
      prefs,
      codes: codes.codes,
      latePenaltyPercent: codes.latePenaltyPercent,
      notifications,
      terms: terms.terms,
    };
  }, []);

  if (loading) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;
  if (!data) return null;

  async function savePrefs(patch: Partial<NotificationPreferences>) {
    try {
      await api("/notification-preferences", { method: "PATCH", body: patch });
      toast.show("Saved.");
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function updateTerm(id: string, patch: Record<string, unknown>) {
    try {
      await api(`/terms/${id}`, { method: "PATCH", body: patch });
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function updateLatePenalty(latePenaltyPercent: number) {
    try {
      await api("/codes/late-penalty", { method: "PUT", body: { latePenaltyPercent } });
      toast.show("Saved. Every late mark now loses this much.");
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function updateCode(id: string, patch: Partial<GradeCode>) {
    try {
      await api(`/codes/${id}`, { method: "PATCH", body: patch });
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">
            {user?.username}
            {user?.email ? ` · ${user.email}` : ""}
          </div>
          <h1>Settings</h1>
        </div>
      </div>

      {isStaff && (
        <div className="card">
          <h2>Pending notifications</h2>
          <p className="small muted">
            A mark left pending stays out of the average, so it can sit unnoticed. This is how
            loudly you would like to be reminded.
          </p>
          <div className="fields">
            <Field label="Digest">
              <select
                value={data.prefs.pendingDigest}
                onChange={(e) => savePrefs({ pendingDigest: e.target.value as "OFF" })}
              >
                <option value="DAILY">Every day</option>
                <option value="WEEKLY">Mondays</option>
                <option value="OFF">Never</option>
              </select>
            </Field>
            <Field label="At (school time)">
              <select
                value={data.prefs.digestHour}
                onChange={(e) => savePrefs({ digestHour: Number(e.target.value) })}
              >
                {Array.from({ length: 24 }, (_, hour) => (
                  <option key={hour} value={hour}>
                    {hour.toString().padStart(2, "0")}:00
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Only after" hint="How long a mark may sit before it is worth a nudge.">
              <select
                value={data.prefs.pendingAfterDays}
                onChange={(e) => savePrefs({ pendingAfterDays: Number(e.target.value) })}
              >
                <option value={0}>Straight away</option>
                <option value={1}>1 day</option>
                <option value={3}>3 days</option>
                <option value={7}>A week</option>
              </select>
            </Field>
          </div>
          <label className="row small" style={{ gap: 8, marginBottom: 12 }}>
            <input
              type="checkbox"
              style={{ width: "auto" }}
              checked={data.prefs.emailEnabled}
              onChange={(e) => savePrefs({ emailEnabled: e.target.checked })}
            />
            Email it to me as well as showing it in the app
          </label>
          <button
            className="secondary"
            onClick={async () => {
              setSendNote(null);
              try {
                const result = await api<{ emailsSent: number; notificationsCreated: number }>(
                  "/notifications/send-pending-digest",
                  { method: "POST" },
                );
                const text =
                  result.emailsSent > 0
                    ? "Sent — check your inbox."
                    : result.notificationsCreated > 0
                      ? "Added to your notifications below. No email went out: email is switched off for your account or on this server."
                      : "Nothing is pending in your classes right now, so there was nothing to send.";
                setSendNote({ tone: "info", text });
                toast.show(text);
                refresh();
              } catch (caught) {
                setSendNote({ tone: "error", text: errorMessage(caught) });
                toast.show(errorMessage(caught), "bad");
              }
            }}
          >
            Send me one now
          </button>

          <h3 style={{ marginTop: 20 }}>Outstanding marks</h3>
          <p className="small muted">
            Monday and Wednesday at noon, a list of every MWP, MWA, MUR, INC and REDO in your
            classes, so you can follow up on Tuesday and Thursday and collect the missing work.
          </p>
          <label className="row small" style={{ gap: 8, marginBottom: 12 }}>
            <input
              type="checkbox"
              style={{ width: "auto" }}
              checked={data.prefs.followUpDigest}
              onChange={(e) => savePrefs({ followUpDigest: e.target.checked })}
            />
            Send me the Monday and Wednesday list
          </label>
          <button
            className="secondary"
            onClick={async () => {
              setSendNote(null);
              try {
                const result = await api<{ recipients: number; emailsSent: number }>(
                  "/notifications/send-follow-up-digest",
                  { method: "POST" },
                );
                const text =
                  result.recipients === 0
                    ? "Nothing outstanding in your classes right now, so there was nothing to send."
                    : result.emailsSent > 0
                      ? "Sent — check your inbox."
                      : "Added to your notifications below. No email went out: email is switched off for your account or on this server.";
                setSendNote({ tone: "info", text });
                toast.show(text);
                refresh();
              } catch (caught) {
                setSendNote({ tone: "error", text: errorMessage(caught) });
                toast.show(errorMessage(caught), "bad");
              }
            }}
          >
            Send me this list now
          </button>
          {sendNote && (
            <div className={`notice ${sendNote.tone}`} style={{ marginTop: 12 }}>
              {sendNote.text}
            </div>
          )}
        </div>
      )}

      {hasChildren && (
        <div className="card">
          <h2>{isStudent ? "About your classes" : "About your children"}</h2>
          <p className="small muted">
            {isStudent
              ? "What the school tells you about your classes."
              : "What the school tells you about your child’s work."}
          </p>
          {!isStudent && (
            <>
              <label className="row small" style={{ gap: 8, marginBottom: 8 }}>
                <input
                  type="checkbox"
                  style={{ width: "auto" }}
                  checked={data.prefs.markAlerts}
                  onChange={(e) => savePrefs({ markAlerts: e.target.checked })}
                />
                Tell me when a mark is entered as missing work, a make-up, incomplete, or a redo
              </label>
              <label className="row small" style={{ gap: 8, marginBottom: 8 }}>
                <input
                  type="checkbox"
                  style={{ width: "auto" }}
                  checked={data.prefs.weeklyReport}
                  onChange={(e) => savePrefs({ weeklyReport: e.target.checked })}
                />
                Send me the weekly progress report
              </label>
            </>
          )}
          <label className="row small" style={{ gap: 8, marginBottom: 8 }}>
            <input
              type="checkbox"
              style={{ width: "auto" }}
              checked={data.prefs.planAlerts}
              onChange={(e) => savePrefs({ planAlerts: e.target.checked })}
            />
            Tell me when a lesson plan is published or changed
          </label>
          <label className="row small" style={{ gap: 8 }}>
            <input
              type="checkbox"
              style={{ width: "auto" }}
              checked={data.prefs.emailEnabled}
              onChange={(e) => savePrefs({ emailEnabled: e.target.checked })}
            />
            Email these to me as well as showing them in the app
          </label>
        </div>
      )}

      {isAdmin && <NoteSettingsCard />}

      {isStaff && (
        <div className="card">
          <div className="row spread" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Terms</h2>
            {isAdmin && <button onClick={() => setAddingTerm(true)}>Add a term</button>}
          </div>
          <p className="small muted">
            A grading period — &ldquo;Quarter 1&rdquo; — and grades live inside one. Exactly one
            term is current: it is the one every new gradebook opens on.
            {!isAdmin && " An administrator maintains this list."}
          </p>

          {data.terms.length === 0 ? (
            <div className="small muted">
              None yet. A gradebook can be made without one, but nothing will say which part of the
              year it covers.
            </div>
          ) : (
            <table className="list">
              <thead>
                <tr>
                  <th>Term</th>
                  <th>Starts</th>
                  <th>Ends</th>
                  <th>Current</th>
                </tr>
              </thead>
              <tbody>
                {data.terms.map((term) => (
                  <tr key={term.id}>
                    <td>
                      {isAdmin ? (
                        <input
                          defaultValue={term.name}
                          onBlur={(e) =>
                            e.target.value !== term.name &&
                            updateTerm(term.id, { name: e.target.value })
                          }
                        />
                      ) : (
                        <b>{term.name}</b>
                      )}
                    </td>
                    <td>
                      {isAdmin ? (
                        <input
                          type="date"
                          value={term.startDate.slice(0, 10)}
                          onChange={(e) =>
                            e.target.value && updateTerm(term.id, { startDate: e.target.value })
                          }
                        />
                      ) : (
                        <span className="muted">{term.startDate.slice(0, 10)}</span>
                      )}
                    </td>
                    <td>
                      {isAdmin ? (
                        <input
                          type="date"
                          value={term.endDate.slice(0, 10)}
                          onChange={(e) =>
                            e.target.value && updateTerm(term.id, { endDate: e.target.value })
                          }
                        />
                      ) : (
                        <span className="muted">{term.endDate.slice(0, 10)}</span>
                      )}
                    </td>
                    <td>
                      {isAdmin ? (
                        <label className="row small" style={{ gap: 6 }}>
                          <input
                            type="radio"
                            name="current-term"
                            style={{ width: "auto" }}
                            checked={term.isCurrent}
                            onChange={() => updateTerm(term.id, { isCurrent: true })}
                          />
                          {term.isCurrent ? "Current" : "Make current"}
                        </label>
                      ) : term.isCurrent ? (
                        <span className="chip">Current</span>
                      ) : (
                        <span className="muted small">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      <div className="card">
        <div className="row spread" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Grade codes</h2>
          {isAdmin && <button onClick={() => setAdding(true)}>Add a code</button>}
        </div>
        <p className="small muted">
          What a mark means when there is no number. <b>ABS</b> (absent, no make-up) and <b>MWP</b> (missing work, present) are
          deliberately different: absent leaves the average alone, missing counts as a zero.
          {isAdmin
            ? " A built-in code can be relabelled or given a different treatment, but never deleted — every mark ever recorded refers to it."
            : " An administrator maintains this list."}
        </p>

        <table className="list">
          <thead>
            <tr>
              <th>Code</th>
              <th>Label</th>
              <th>What it does</th>
              <th className="num">Penalty</th>
              <th>Admin approves</th>
              <th>Active</th>
            </tr>
          </thead>
          <tbody>
            {data.codes.map((code) => (
              <tr key={code.id}>
                <td>
                  <span className="chip" style={{ background: `${code.color}22`, color: code.color }}>
                    {code.code}
                  </span>
                </td>
                <td>
                  {isAdmin ? (
                    <input
                      defaultValue={code.label}
                      onBlur={(e) =>
                        e.target.value !== code.label && updateCode(code.id, { label: e.target.value })
                      }
                    />
                  ) : (
                    code.label
                  )}
                </td>
                <td style={{ minWidth: 240 }}>
                  {isAdmin ? (
                    <select
                      value={code.treatment}
                      onChange={(e) =>
                        updateCode(code.id, { treatment: e.target.value as GradeCode["treatment"] })
                      }
                    >
                      {TREATMENTS.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    TREATMENTS.find((t) => t.value === code.treatment)?.label
                  )}
                  <div className="small muted">
                    {TREATMENTS.find((t) => t.value === code.treatment)?.note}
                  </div>
                </td>
                <td className="num">{code.penaltyPercent ? `${code.penaltyPercent}%` : "—"}</td>
                <td>
                  {isAdmin ? (
                    <input
                      type="checkbox"
                      style={{ width: "auto" }}
                      checked={code.requiresApproval}
                      title="A teacher choosing this code files a request; an administrator approves it."
                      onChange={(e) => updateCode(code.id, { requiresApproval: e.target.checked })}
                    />
                  ) : code.requiresApproval ? (
                    "Yes"
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  {isAdmin ? (
                    <input
                      type="checkbox"
                      style={{ width: "auto" }}
                      checked={code.isActive}
                      onChange={(e) => updateCode(code.id, { isActive: e.target.checked })}
                    />
                  ) : code.isActive ? (
                    "Yes"
                  ) : (
                    "No"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <h3 style={{ marginTop: 20 }}>Late work</h3>
        <p className="small muted">
          A teacher types the points late work earned with an L after them (<b>9L</b>), and this much comes off in the
          grade: 9L on a 10-point assignment counts as{" "}
          {Math.round(9 * (1 - data.latePenaltyPercent / 100) * 100) / 100}. Changing it changes every late mark already
          given.
        </p>
        <div className="row" style={{ gap: 8 }}>
          <span className="small">Late penalty</span>
          {isAdmin ? (
            <input
              type="number"
              min={0}
              max={100}
              step="any"
              style={{ width: 90 }}
              defaultValue={data.latePenaltyPercent}
              aria-label="Late penalty percent"
              onBlur={(e) => {
                const value = Number(e.target.value);
                if (e.target.value === "" || Number.isNaN(value) || value < 0 || value > 100) {
                  toast.show("The late penalty is a percentage from 0 to 100.", "bad");
                  return;
                }
                if (value !== data.latePenaltyPercent) void updateLatePenalty(value);
              }}
            />
          ) : (
            <b>{data.latePenaltyPercent}</b>
          )}
          <span className="small">%</span>
        </div>
      </div>

      <div className="card">
        <h2>Recent notifications</h2>
        {data.notifications.notifications.length === 0 ? (
          <div className="small muted">Nothing yet.</div>
        ) : (
          <table className="list">
            <tbody>
              {data.notifications.notifications.map((notification) => (
                <tr key={notification.id}>
                  <td>
                    <b>{notification.title}</b>
                    <div className="small muted">{notification.body}</div>
                  </td>
                  <td className="muted small num">
                    {new Date(notification.createdAt).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {addingTerm && (
        <AddTermDialog
          isFirst={data.terms.length === 0}
          onClose={() => setAddingTerm(false)}
          onDone={() => {
            setAddingTerm(false);
            reload();
          }}
        />
      )}

      {adding && (
        <AddCodeDialog
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            reload();
          }}
        />
      )}
    </div>
  );
}

/// The school year, in the pieces a report card is written for.
function AddTermDialog({
  isFirst,
  onClose,
  onDone,
}: {
  isFirst: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  // The first term a school makes is the one it is in.
  const [isCurrent, setIsCurrent] = useState(isFirst);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/terms", { method: "POST", body: { name, startDate, endDate, isCurrent } });
      toast.show("Term added.");
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Add a term"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="term-form" disabled={busy}>
            {busy ? "Adding…" : "Add"}
          </button>
        </>
      }
    >
      <form id="term-form" onSubmit={submit}>
        {error && (
          <div className="notice error" style={{ marginBottom: 12 }}>
            {error}
          </div>
        )}
        <Field label="Name" hint="What the school calls it: Quarter 1, Michaelmas.">
          <input value={name} onChange={(e) => setName(e.target.value)} required />
        </Field>
        <div className="fields">
          <Field label="Starts">
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              required
            />
          </Field>
          <Field label="Ends">
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              required
            />
          </Field>
        </div>
        <label className="row small" style={{ gap: 8 }}>
          <input
            type="checkbox"
            style={{ width: "auto" }}
            checked={isCurrent}
            onChange={(e) => setIsCurrent(e.target.checked)}
          />
          This is the term the school is in now
        </label>
      </form>
    </Dialog>
  );
}

function AddCodeDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [treatment, setTreatment] = useState<GradeCode["treatment"]>("EXCLUDED");
  const [color, setColor] = useState("#4a6b6d");
  const [penaltyPercent, setPenalty] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/codes", {
        method: "POST",
        body: {
          code,
          label,
          treatment,
          color,
          penaltyPercent: penaltyPercent === "" ? null : Number(penaltyPercent),
        },
      });
      toast.show("Code added.");
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Add a grade code"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="code-form" disabled={busy}>
            {busy ? "Adding…" : "Add"}
          </button>
        </>
      }
    >
      <form id="code-form" onSubmit={submit}>
        {error && (
          <div className="notice error" style={{ marginBottom: 12 }}>
            {error}
          </div>
        )}
        <div className="fields">
          <Field label="Code" hint="What gets typed in the grid.">
            <input value={code} onChange={(e) => setCode(e.target.value)} maxLength={4} required />
          </Field>
          <Field label="Label">
            <input value={label} onChange={(e) => setLabel(e.target.value)} required />
          </Field>
        </div>
        <Field label="What it does to the average">
          <select
            value={treatment}
            onChange={(e) => setTreatment(e.target.value as GradeCode["treatment"])}
          >
            {TREATMENTS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label} — {t.note}
              </option>
            ))}
          </select>
        </Field>
        <div className="fields">
          <Field label="Colour">
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
          </Field>
          <Field
            label="Penalty %"
            hint="Applied when the mark has points too — a late hand-in at 10%."
          >
            <input
              type="number"
              min={0}
              max={100}
              value={penaltyPercent}
              onChange={(e) => setPenalty(e.target.value)}
            />
          </Field>
        </div>
      </form>
    </Dialog>
  );
}

/// Who may read other staff's notes about a student. Off by default: a note is private
/// to its author, and an administrator (who reads every note) opens it up for the school.
function NoteSettingsCard() {
  const toast = useToast();
  const { data, loading, error, refresh } = useAsync(
    () => api<{ teachersSeeTeacherNotes: boolean; teachersSeeAdminNotes: boolean }>("/note-settings"),
    [],
  );

  if (loading && !data) return <Spinner />;
  if (error || !data) return error ? <div className="notice error">{error}</div> : null;

  async function change(patch: Partial<typeof data>) {
    try {
      await api("/note-settings", { method: "PATCH", body: patch });
      toast.show("Saved.");
      refresh();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  return (
    <div className="card">
      <h2>Notes about students</h2>
      <p className="small muted">
        Staff can keep private notes on a student, including what was said in a conversation with
        the student or a parent. Administrators read every note. By default a teacher reads only
        their own; switch these on to let teachers read more, always limited to students in their
        own classes. Students and parents never see notes.
      </p>
      <label className="row small" style={{ gap: 8, marginBottom: 8 }}>
        <input
          type="checkbox"
          style={{ width: "auto" }}
          checked={data.teachersSeeTeacherNotes}
          onChange={(e) => change({ teachersSeeTeacherNotes: e.target.checked })}
        />
        Teachers can read other teachers&rsquo; notes about their students
      </label>
      <label className="row small" style={{ gap: 8 }}>
        <input
          type="checkbox"
          style={{ width: "auto" }}
          checked={data.teachersSeeAdminNotes}
          onChange={(e) => change({ teachersSeeAdminNotes: e.target.checked })}
        />
        Teachers can read administrators&rsquo; notes about their students
      </label>
    </div>
  );
}
