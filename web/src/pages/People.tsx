import { useState } from "react";
import { api } from "../api/client";
import type { Role, Student, User } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Dialog, Field, Spinner, errorMessage, useAsync, useToast } from "../components/common";
import { StudentRecords } from "./Students";

interface LinkedStudent {
  id: string;
  displayName: string;
  gradeLevel: string | null;
  relationship: string | null;
  canViewGrades: boolean;
  isPrimary: boolean;
}

/* The four layers, said once in the school's own words. This table is the
   reference the office actually needs when deciding what kind of account
   somebody should be given. */
const ROLES: { value: Role; label: string; sees: string }[] = [
  { value: "ADMIN", label: "Administrator", sees: "Everything: every class, every account, and the school's own setup." },
  { value: "TEACHER", label: "Teacher", sees: "Only the classes they are assigned to — rosters, marks and their own templates." },
  { value: "PARENT", label: "Parent", sees: "Only the children they are linked to, and only once a teacher has published." },
  { value: "STUDENT", label: "Student", sees: "Only their own classes, on the same published-only terms as a parent." },
];

const roleLabel = (role: Role) => ROLES.find((r) => r.value === role)?.label ?? role;

/// Accounts, and what each one can see. Administrators only: this is the screen
/// where the four layers are actually handed out.
export function People() {
  const { user: me } = useAuth();
  const toast = useToast();
  const [view, setView] = useState<"accounts" | "students">("accounts");
  const [filter, setFilter] = useState<Role | "ALL">("ALL");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [issued, setIssued] = useState<{ user: User; password: string } | null>(null);
  const [linking, setLinking] = useState<User | null>(null);
  const [editing, setEditing] = useState<User | null>(null);

  const { data, loading, error, reload } = useAsync(async () => {
    const [users, students] = await Promise.all([
      api<{ users: User[] }>("/users?includeInactive=true"),
      api<{ students: Student[] }>("/students"),
    ]);
    return { users: users.users, students: students.students };
  }, []);

  if (loading) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;
  if (!data) return null;

  const needle = query.trim().toLowerCase();
  const shown = data.users.filter(
    (user) =>
      (filter === "ALL" || user.role === filter) &&
      (needle === "" ||
        user.name.toLowerCase().includes(needle) ||
        user.username.toLowerCase().includes(needle) ||
        user.email.toLowerCase().includes(needle)),
  );

  const studentName = (id: string | null) =>
    data.students.find((s) => s.id === id)?.displayName ?? "—";

  async function change(user: User, patch: { role?: Role; isActive?: boolean }) {
    try {
      await api(`/users/${user.id}`, { method: "PATCH", body: patch });
      toast.show("Saved.");
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function resetPassword(user: User) {
    try {
      const { temporaryPassword } = await api<{ temporaryPassword: string }>(
        `/users/${user.id}/reset-password`,
        { method: "POST" },
      );
      setIssued({ user, password: temporaryPassword });
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">School setup</div>
          <h1>People</h1>
        </div>
        {view === "accounts" && <button onClick={() => setAdding(true)}>Add an account</button>}
      </div>

      {/* Two halves of the same question. An account is a way in; a student
          record is a child the school keeps marks for, and most of them never
          sign in at all. */}
      <div className="alphabet">
        <button
          className={`alpha ${view === "accounts" ? "active" : ""}`}
          onClick={() => setView("accounts")}
        >
          Accounts
        </button>
        <button
          className={`alpha ${view === "students" ? "active" : ""}`}
          onClick={() => setView("students")}
        >
          Students
        </button>
      </div>

      {view === "students" && <StudentRecords />}

      <div className="card" hidden={view !== "accounts"}>
        <h2>What each kind of account sees</h2>
        <table className="list">
          <tbody>
            {ROLES.map((role) => (
              <tr key={role.value}>
                <td style={{ width: 160 }}>
                  <b>{role.label}</b>
                  <div className="small muted">
                    {data.users.filter((u) => u.role === role.value && u.isActive).length} active
                  </div>
                </td>
                <td className="small muted">{role.sees}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card" hidden={view !== "accounts"}>
        <div className="row spread" style={{ marginBottom: 10, gap: 10 }}>
          <h2 style={{ margin: 0 }}>Accounts</h2>
          <div className="row" style={{ gap: 8 }}>
            <input
              placeholder="Search name, login ID or email"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select value={filter} onChange={(e) => setFilter(e.target.value as Role | "ALL")}>
              <option value="ALL">Everyone</option>
              {ROLES.map((role) => (
                <option key={role.value} value={role.value}>
                  {role.label}s
                </option>
              ))}
            </select>
          </div>
        </div>

        <table className="list">
          <thead>
            <tr>
              <th>Name</th>
              <th>Login ID / Email</th>
              <th>Role</th>
              <th>Sees</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((user) => (
              <tr key={user.id} style={user.isActive ? undefined : { opacity: 0.55 }}>
                <td>
                  <b>{user.name}</b>
                  {user.mustChangePassword && (
                    <div className="small muted">Has not set their own password yet</div>
                  )}
                  {!user.isActive && <div className="small muted">Deactivated</div>}
                </td>
                <td>
                  <b>{user.username}</b>
                  <div className="small muted">{user.email}</div>
                </td>
                <td style={{ minWidth: 150 }}>
                  {/* A student login is bound to its student record, so its role
                      is fixed; the others can be moved between layers. */}
                  {user.role === "STUDENT" || user.id === me?.id ? (
                    <span className="chip">{roleLabel(user.role)}</span>
                  ) : (
                    <select
                      value={user.role}
                      onChange={(e) => change(user, { role: e.target.value as Role })}
                    >
                      {ROLES.filter((r) => r.value !== "STUDENT").map((role) => (
                        <option key={role.value} value={role.value}>
                          {role.label}
                        </option>
                      ))}
                    </select>
                  )}
                </td>
                <td className="small muted">
                  {user.role === "STUDENT" ? (
                    <>Their own classes, as {studentName(user.studentId)}</>
                  ) : (
                    <div className="row" style={{ gap: 8 }}>
                      {user.role === "ADMIN"
                        ? "The whole school"
                        : user.role === "TEACHER"
                          ? "Their own classes"
                          : ""}
                      {/* Staff can be guardians too — a teacher whose children
                          are at the school is a parent here like anybody else. */}
                      <button className="ghost small" onClick={() => setLinking(user)}>
                        Children →
                      </button>
                    </div>
                  )}
                </td>
                <td className="num">
                  <div className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
                    <button className="ghost small" onClick={() => setEditing(user)}>
                      Edit
                    </button>
                    <button className="ghost small" onClick={() => resetPassword(user)}>
                      Reset password
                    </button>
                    {user.id === me?.id ? (
                      <span className="small muted">That&rsquo;s you</span>
                    ) : (
                      <button
                        className="ghost small"
                        onClick={() => change(user, { isActive: !user.isActive })}
                      >
                        {user.isActive ? "Deactivate" : "Reactivate"}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={5} className="small muted">
                  No accounts match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <p className="small muted" style={{ marginTop: 10 }}>
          Deactivating an account signs it out everywhere at once. A reset issues a one-time
          password, shown once, which the person has to replace before they can use the app.
        </p>
      </div>

      {adding && (
        <AddAccountDialog
          students={data.students}
          takenStudentIds={data.users.map((u) => u.studentId).filter(Boolean) as string[]}
          onClose={() => setAdding(false)}
          onDone={(user, password) => {
            setAdding(false);
            setIssued({ user, password });
            reload();
          }}
        />
      )}

      {issued && (
        <Dialog
          title="One-time password"
          onClose={() => setIssued(null)}
          footer={
            <button onClick={() => setIssued(null)}>Done</button>
          }
        >
          <p className="small">
            Give this to <b>{issued.user.name}</b> along with their login ID,{" "}
            <b>{issued.user.username}</b>. It is shown once and never again, and they must replace
            it the first time they sign in.
          </p>
          <div className="notice" style={{ fontSize: "1.3rem", letterSpacing: "0.08em" }}>
            {issued.password}
          </div>
        </Dialog>
      )}

      {editing && (
        <EditAccountDialog
          user={editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            toast.show("Saved.");
            reload();
          }}
        />
      )}

      {linking && (
        <ChildrenDialog
          parent={linking}
          students={data.students}
          onClose={() => setLinking(null)}
        />
      )}
    </div>
  );
}

function AddAccountDialog({
  students,
  takenStudentIds,
  onClose,
  onDone,
}: {
  students: Student[];
  takenStudentIds: string[];
  onClose: () => void;
  onDone: (user: User, password: string) => void;
}) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  // Offered from the email until somebody types one of their own.
  const [username, setUsername] = useState("");
  const [usernameEdited, setUsernameEdited] = useState(false);
  const [role, setRole] = useState<Role>("TEACHER");
  const [studentId, setStudentId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A student login is a sign-in for a child who already has a record; picking
  // that record is what makes the account mean anything. A child who already
  // signs in is not offered twice.
  const withoutLogin = students.filter((s) => !takenStudentIds.includes(s.id));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ user: User; temporaryPassword: string }>("/users", {
        method: "POST",
        body: {
          firstName,
          lastName,
          email,
          username: username.trim() || undefined,
          role,
          ...(role === "STUDENT" ? { studentId } : {}),
        },
      });
      onDone(result.user, result.temporaryPassword);
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Add an account"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="account-form" disabled={busy}>
            {busy ? "Creating…" : "Create"}
          </button>
        </>
      }
    >
      <form id="account-form" onSubmit={submit}>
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
        <Field label="Email" hint="Where we reach them. It is not what they sign in with.">
          <input
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (!usernameEdited) setUsername(e.target.value.split("@")[0]!.toLowerCase());
            }}
            required
          />
        </Field>
        <Field
          label="Login ID"
          hint="What they sign in with. Capitals don't matter, and it stays the same if their email changes."
        >
          <input
            value={username}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => {
              setUsername(e.target.value);
              setUsernameEdited(true);
            }}
            required
          />
        </Field>
        <Field label="Kind of account">
          <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </Field>
        <div className="small muted" style={{ marginTop: -6, marginBottom: 12 }}>
          {ROLES.find((r) => r.value === role)?.sees}
        </div>
        {role === "STUDENT" && (
          <Field label="Signs in as" hint="The student record this login belongs to.">
            <select value={studentId} onChange={(e) => setStudentId(e.target.value)} required>
              <option value="">Choose a student…</option>
              {withoutLogin.map((student) => (
                <option key={student.id} value={student.id}>
                  {student.displayName}
                  {student.gradeLevel ? ` · Grade ${student.gradeLevel}` : ""}
                </option>
              ))}
            </select>
          </Field>
        )}
        {role === "PARENT" && (
          <div className="small muted">
            A parent sees nothing until a child is linked to them — do that from the
            <b> Children</b> button on their row.
          </div>
        )}
        {role === "TEACHER" && (
          <div className="small muted">
            If their own children are at the school, link them from the <b>Children</b> button on
            their row: they will get a Parents View of their own alongside their classes.
          </div>
        )}
      </form>
    </Dialog>
  );
}

function EditAccountDialog({
  user,
  onClose,
  onDone,
}: {
  user: User;
  onClose: () => void;
  onDone: () => void;
}) {
  const [firstName, setFirstName] = useState(user.firstName);
  const [lastName, setLastName] = useState(user.lastName);
  const [honorific, setHonorific] = useState(user.honorific ?? "");
  const [username, setUsername] = useState(user.username);
  const [email, setEmail] = useState(user.email);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/users/${user.id}`, {
        method: "PATCH",
        body: { firstName, lastName, honorific: honorific.trim() || null, username: username.trim(), email: email.trim() },
      });
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Edit ${user.name}`}
      onClose={onClose}
      footer={
        <>
          <button className="secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="edit-account-form" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <form id="edit-account-form" onSubmit={submit}>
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
        <Field
          label="Title"
          hint={`How classes name this teacher: "Mr" shows as "Mr ${lastName}". Leave empty to show the full name.`}
        >
          <input
            value={honorific}
            list="honorifics"
            maxLength={20}
            placeholder="Mr, Mrs, Ms, Dr…"
            onChange={(e) => setHonorific(e.target.value)}
          />
          <datalist id="honorifics">
            {["Mr", "Mrs", "Ms", "Miss", "Dr", "Fr", "Sr", "Br"].map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </Field>
        <Field
          label="Login ID"
          hint="What they sign in with. Changing it means telling them the new one."
        >
          <input
            value={username}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </Field>
        <Field
          label="Email"
          hint="Where we reach them. Changing it does not affect how they sign in."
        >
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </Field>
      </form>
    </Dialog>
  );
}

function ChildrenDialog({
  parent,
  students,
  onClose,
}: {
  parent: User;
  students: Student[];
  onClose: () => void;
}) {
  const toast = useToast();
  const [adding, setAdding] = useState("");
  const [relationship, setRelationship] = useState("");
  const { data, loading, reload } = useAsync(
    () => api<{ students: LinkedStudent[] }>(`/users/${parent.id}/students`),
    [parent.id],
  );

  const linked = data?.students ?? [];
  const available = students.filter((s) => !linked.some((l) => l.id === s.id));

  async function link(studentId: string, body: Record<string, unknown>) {
    try {
      await api(`/students/${studentId}/guardians/${parent.id}`, { method: "PUT", body });
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function unlink(studentId: string) {
    try {
      await api(`/students/${studentId}/guardians/${parent.id}`, { method: "DELETE" });
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  return (
    <Dialog
      title={`${parent.name} — children`}
      onClose={onClose}
      footer={<button onClick={onClose}>Done</button>}
    >
      <p className="small muted">
        The children this account sees as a parent — which is a separate thing from what it sees as
        staff. A guardian can be on the contact list without grade access: untick{" "}
        <b>Sees grades</b> and they keep the link but lose the view.
      </p>

      {loading ? (
        <Spinner />
      ) : (
        <table className="list">
          <tbody>
            {linked.map((child) => (
              <tr key={child.id}>
                <td>
                  <b>{child.displayName}</b>
                  <div className="small muted">
                    {child.relationship ?? "Guardian"}
                    {child.gradeLevel ? ` · Grade ${child.gradeLevel}` : ""}
                  </div>
                </td>
                <td className="small">
                  <label className="row" style={{ gap: 6 }}>
                    <input
                      type="checkbox"
                      style={{ width: "auto" }}
                      checked={child.canViewGrades}
                      onChange={(e) =>
                        link(child.id, {
                          relationship: child.relationship ?? undefined,
                          canViewGrades: e.target.checked,
                          isPrimary: child.isPrimary,
                        })
                      }
                    />
                    Sees grades
                  </label>
                </td>
                <td className="num">
                  <button className="ghost small" onClick={() => unlink(child.id)}>
                    Unlink
                  </button>
                </td>
              </tr>
            ))}
            {linked.length === 0 && (
              <tr>
                <td className="small muted">No children linked yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      )}

      <div className="fields" style={{ marginTop: 14 }}>
        <Field label="Link a child">
          <select value={adding} onChange={(e) => setAdding(e.target.value)}>
            <option value="">Choose a student…</option>
            {available.map((student) => (
              <option key={student.id} value={student.id}>
                {student.displayName}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Relationship" hint="Mother, Father, Grandparent…">
          <input value={relationship} onChange={(e) => setRelationship(e.target.value)} />
        </Field>
      </div>
      <button
        className="secondary"
        disabled={!adding}
        onClick={async () => {
          await link(adding, {
            relationship: relationship || undefined,
            canViewGrades: true,
            isPrimary: linked.length === 0,
          });
          setAdding("");
          setRelationship("");
        }}
      >
        Link
      </button>
    </Dialog>
  );
}
