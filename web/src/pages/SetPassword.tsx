import { useState } from "react";
import { useAuth } from "../auth/AuthContext";
import { Field, errorMessage } from "../components/common";

/// Shown to anyone still carrying a password an administrator issued. Until it is
/// replaced, this is the only screen the API will serve them.
export function SetPassword() {
  const { user, changePassword, signOut } = useAuth();
  const [currentPassword, setCurrent] = useState("");
  const [newPassword, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (newPassword !== confirm) {
      setError("Those two passwords are not the same");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await changePassword(currentPassword, newPassword);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="signin">
      <form className="signin-card" onSubmit={submit}>
        <img src="/logo.png" alt="" />
        <h1>Choose a password</h1>
        <p className="sub">
          {user?.username} — the password you were given is known to whoever issued it, so pick your
          own before going on.
        </p>

        {error && (
          <div className="notice error" style={{ marginBottom: 14 }}>
            {error}
          </div>
        )}

        <Field label="The password you were given">
          <input
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrent(e.target.value)}
            required
            autoFocus
          />
        </Field>
        <Field label="New password" hint="At least 8 characters.">
          <input
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNext(e.target.value)}
            minLength={8}
            required
          />
        </Field>
        <Field label="New password again">
          <input
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            minLength={8}
            required
          />
        </Field>

        <button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save and continue"}
        </button>
        <button
          type="button"
          className="ghost small"
          style={{ width: "100%", justifyContent: "center", marginTop: 8 }}
          onClick={() => signOut()}
        >
          Sign out instead
        </button>
      </form>
    </div>
  );
}
