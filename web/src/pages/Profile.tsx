import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Field, Spinner, errorMessage, useAsync, useToast } from "../components/common";

interface AddressList {
  accountEmail: string;
  max: number;
  addresses: { id: string; email: string; verified: boolean }[];
}

type Note = { tone: "info" | "error"; text: string };

/// Everything that belongs to one person, as opposed to the school: who they are,
/// where their email goes, and their password. (School Setup is the org-wide page.)
export function Profile() {
  const { user } = useAuth();

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">{user?.username}</div>
          <h1>
            {user?.firstName} {user?.lastName}
          </h1>
        </div>
      </div>

      <NotificationAddresses />
      <PasswordCard />

      <div className="card">
        <h2>What you are told, and when</h2>
        <p className="small muted">
          Digests, alerts and weekly reports are switched on and off in{" "}
          <Link to="/settings">Settings</Link>.
        </p>
      </div>
    </div>
  );
}

function NotificationAddresses() {
  const toast = useToast();
  const { data, loading, error, refresh } = useAsync(
    () => api<AddressList>("/notification-addresses"),
    [],
  );
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [note, setNote] = useState<Note | null>(null);

  if (loading && !data) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;
  if (!data) return null;

  async function run(action: () => Promise<string | void>) {
    setBusy(true);
    setNote(null);
    try {
      const message = await action();
      if (message) {
        setNote({ tone: "info", text: message });
        toast.show(message);
      }
      refresh();
    } catch (caught) {
      setNote({ tone: "error", text: errorMessage(caught) });
      toast.show(errorMessage(caught), "bad");
    } finally {
      setBusy(false);
    }
  }

  const full = data.addresses.length >= data.max;

  return (
    <div className="card">
      <h2>Where your notifications go</h2>
      <p className="small muted">
        Every notification email — digests, alerts, weekly reports — goes to all of these. An
        address you add receives nothing until you confirm it with the code we email to it.
      </p>

      {note && (
        <div className={`notice ${note.tone}`} style={{ marginBottom: 12 }}>
          {note.text}
        </div>
      )}

      <div className="stack" style={{ gap: 10 }}>
        <div>
          <strong>{data.accountEmail}</strong>
          <div className="small muted">Your sign-in address. Always included.</div>
        </div>

        {data.addresses.map((address) => (
          <div key={address.id} className="row spread" style={{ flexWrap: "wrap", gap: 8 }}>
            <div>
              <strong>{address.email}</strong>
              <div className="small muted">
                {address.verified ? "Confirmed" : "Waiting for the code we emailed to it"}
              </div>
            </div>
            <div className="row" style={{ gap: 8 }}>
              {!address.verified && (
                <>
                  <input
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="6-digit code"
                    style={{ width: 120 }}
                    value={codes[address.id] ?? ""}
                    onChange={(e) => setCodes({ ...codes, [address.id]: e.target.value })}
                  />
                  <button
                    disabled={busy || (codes[address.id] ?? "").trim().length !== 6}
                    onClick={() =>
                      run(async () => {
                        await api(`/notification-addresses/${address.id}/verify`, {
                          method: "POST",
                          body: { code: (codes[address.id] ?? "").trim() },
                        });
                        return `${address.email} is confirmed.`;
                      })
                    }
                  >
                    Confirm
                  </button>
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const result = await api<{ codeEmailed: boolean }>(
                          `/notification-addresses/${address.id}/resend`,
                          { method: "POST" },
                        );
                        return result.codeEmailed
                          ? `A new code is on its way to ${address.email}.`
                          : "Email is switched off on this server, so no code could be sent.";
                      })
                    }
                  >
                    Send a new code
                  </button>
                </>
              )}
              <button
                className="ghost"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await api(`/notification-addresses/${address.id}`, { method: "DELETE" });
                    return `${address.email} removed.`;
                  })
                }
              >
                Remove
              </button>
            </div>
          </div>
        ))}
      </div>

      <form
        className="row"
        style={{ marginTop: 16, gap: 8, flexWrap: "wrap" }}
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const result = await api<{ codeEmailed: boolean }>("/notification-addresses", {
              method: "POST",
              body: { email },
            });
            const added = email.trim();
            setEmail("");
            return result.codeEmailed
              ? `We emailed a 6-digit code to ${added}. Enter it above to confirm.`
              : "Added, but email is switched off on this server, so no code could be sent.";
          });
        }}
      >
        <input
          type="email"
          required
          placeholder={full ? `Up to ${data.max} extra addresses` : "Another email address"}
          style={{ flex: "1 1 240px" }}
          value={email}
          disabled={full}
          onChange={(e) => setEmail(e.target.value)}
        />
        <button type="submit" disabled={busy || full}>
          Add address
        </button>
      </form>
    </div>
  );
}

function PasswordCard() {
  const { changePassword } = useAuth();
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (next !== again) {
      setNote({ tone: "error", text: "Those two passwords are not the same" });
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      await changePassword(current, next);
      setCurrent("");
      setNext("");
      setAgain("");
      setNote({ tone: "info", text: "Password changed. Your other devices have been signed out." });
      toast.show("Password changed.");
    } catch (caught) {
      setNote({ tone: "error", text: errorMessage(caught) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2>Password</h2>
      <p className="small muted">
        Changing it signs you out everywhere else, including the school&rsquo;s other apps.
      </p>
      {note && (
        <div className={`notice ${note.tone}`} style={{ marginBottom: 12 }}>
          {note.text}
        </div>
      )}
      <div className="fields">
        <Field label="Current password">
          <input
            type="password"
            autoComplete="current-password"
            required
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </Field>
        <Field label="New password" hint="At least 8 characters.">
          <input
            type="password"
            autoComplete="new-password"
            minLength={8}
            required
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
        </Field>
        <Field label="New password again">
          <input
            type="password"
            autoComplete="new-password"
            minLength={8}
            required
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
        </Field>
      </div>
      <button type="submit" disabled={busy}>
        {busy ? "Saving…" : "Change password"}
      </button>
    </form>
  );
}
