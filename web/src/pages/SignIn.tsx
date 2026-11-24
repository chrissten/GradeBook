import { useState } from "react";
import { useAuth } from "../auth/AuthContext";
import { Field, errorMessage } from "../components/common";
import { Version } from "../components/Version";

export function SignIn() {
  const { signIn } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(username, password);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="signin">
      <form className="signin-card" onSubmit={submit}>
        <img src="/logo.png" alt="Duc in Altum Classical Academy" />
        <h1>Gradebook</h1>
        <p className="sub">Sign in to your school account.</p>

        {error && (
          <div className="notice error" style={{ marginBottom: 14 }}>
            {error}
          </div>
        )}

        <Field label="Login ID">
          {/* Capitals do not matter: a phone capitalising the first letter must
              not keep anyone out. */}
          <input
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
            autoFocus
          />
        </Field>
        <Field label="Password">
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </Field>

        <button type="submit" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
        <p className="sub" style={{ marginTop: 18, marginBottom: 0, fontSize: "0.75rem", textAlign: "center" }}>
          <Version />
        </p>
      </form>
    </div>
  );
}
