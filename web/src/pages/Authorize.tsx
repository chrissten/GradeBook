import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Spinner, errorMessage } from "../components/common";

interface Preview {
  app: { name: string; trusted: boolean };
  user: { name: string; username: string; role: string };
}

const ROLE_NAMES: Record<string, string> = {
  ADMIN: "Administrator",
  TEACHER: "Teacher",
  PARENT: "Parent",
  STUDENT: "Student",
};

/// Where another Duc in Altum app sends someone to sign in. Signed in already, this
/// is one click (none, for a school-run app marked trusted); signed out, the
/// ordinary sign-in screen shows first and brings them back here.
///
/// The address carries the standard OpenID Connect parameters. Nothing here is
/// trusted: the API checks the app, the return address and the person before it
/// hands anything back.
export function Authorize() {
  const { user, signOut } = useAuth();
  const [query] = useSearchParams();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const params = Object.fromEntries(query.entries());

  async function decide(approve: boolean) {
    setBusy(true);
    try {
      const { redirectTo } = await api<{ redirectTo: string }>("/oauth/authorize", {
        method: "POST",
        body: { ...params, approve },
      });
      window.location.replace(redirectTo);
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  useEffect(() => {
    // Once only: the code is single-use, and a second run would mint another.
    if (started.current) return;
    started.current = true;
    const search = new URLSearchParams(params).toString();
    api<Preview>(`/oauth/authorize?${search}`)
      .then((result) => {
        setPreview(result);
        if (result.app.trusted) void decide(true);
      })
      .catch((caught) => setError(errorMessage(caught)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="signin">
      <div className="signin-card">
        <img src="/logo.png" alt="Duc in Altum Classical Academy" />

        {error ? (
          <>
            <h1>Can't sign you in</h1>
            <div className="notice error" style={{ margin: "14px 0" }}>
              {error}
            </div>
            <button className="secondary" onClick={() => void signOut()}>
              Sign in as someone else
            </button>
          </>
        ) : !preview || preview.app.trusted ? (
          <>
            <h1>{preview ? `Opening ${preview.app.name}…` : "One moment…"}</h1>
            <Spinner />
          </>
        ) : (
          <>
            <h1>Sign in to {preview.app.name}</h1>
            <p className="sub">
              {preview.app.name} will be told who you are: your name, your login ID, and what kind of
              account you have. It will not see your password or your grades.
            </p>
            <div className="card" style={{ margin: "14px 0" }}>
              <strong>{preview.user.name}</strong>
              <div className="small muted">
                {preview.user.username} · {ROLE_NAMES[preview.user.role] ?? preview.user.role}
              </div>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <button disabled={busy} onClick={() => void decide(true)}>
                {busy ? "Signing in…" : `Continue as ${user?.firstName ?? preview.user.name}`}
              </button>
              <button className="secondary" disabled={busy} onClick={() => void decide(false)}>
                Cancel
              </button>
            </div>
            <p className="small" style={{ marginTop: 14 }}>
              Not you?{" "}
              <button className="ghost small" onClick={() => void signOut()}>
                Sign in as someone else
              </button>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
