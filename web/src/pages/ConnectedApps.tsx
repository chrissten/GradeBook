import { useState } from "react";
import { api } from "../api/client";
import {
  Dialog,
  Empty,
  Field,
  Spinner,
  errorMessage,
  useAsync,
  useToast,
} from "../components/common";

type Role = "ADMIN" | "TEACHER" | "PARENT" | "STUDENT";
const ROLES: { value: Role; label: string }[] = [
  { value: "ADMIN", label: "Administrators" },
  { value: "TEACHER", label: "Teachers" },
  { value: "PARENT", label: "Parents" },
  { value: "STUDENT", label: "Students" },
];

interface AppClient {
  id: string;
  clientId: string;
  name: string;
  redirectUris: string[];
  allowedRoles: Role[];
  trusted: boolean;
  isActive: boolean;
  confidential: boolean;
}

/// The school's other apps that sign people in with their gradebook account. An app
/// that is not listed here cannot ask anyone who they are.
export function ConnectedApps() {
  const toast = useToast();
  const { data, loading, error, reload } = useAsync(
    () => api<{ clients: AppClient[] }>("/oauth-clients"),
    [],
  );
  const [editing, setEditing] = useState<AppClient | "new" | null>(null);
  const [secret, setSecret] = useState<{ app: string; value: string } | null>(null);

  async function patch(client: AppClient, body: Partial<AppClient>) {
    try {
      await api(`/oauth-clients/${client.id}`, { method: "PATCH", body });
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function newSecret(client: AppClient) {
    if (!confirm(`Make a new secret for ${client.name}? The old one stops working at once.`)) return;
    try {
      const result = await api<{ clientSecret: string }>(`/oauth-clients/${client.id}/secret`, {
        method: "POST",
      });
      setSecret({ app: client.name, value: result.clientSecret });
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function signOutEveryone(client: AppClient) {
    if (!confirm(`Sign everyone out of ${client.name}?`)) return;
    try {
      const { ended } = await api<{ ended: number }>(
        `/oauth-clients/${client.id}/sign-out-everyone`,
        { method: "POST" },
      );
      toast.show(`Ended ${ended} ${ended === 1 ? "session" : "sessions"}`);
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  if (loading && !data) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;
  const clients = data?.clients ?? [];

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">School Setup</div>
          <h1>Connected apps</h1>
          <div className="small muted">
            Other school apps that let people sign in with their gradebook account — one login for
            everything.
          </div>
        </div>
        <button onClick={() => setEditing("new")}>Add an app</button>
      </div>

      {clients.length === 0 ? (
        <div className="card">
          <Empty title="No apps connected yet">
            Add an app here before it can use gradebook sign-in.
          </Empty>
        </div>
      ) : (
        <div className="card">
          <table className="list">
            <thead>
              <tr>
                <th>App</th>
                <th>Who can use it</th>
                <th>Returns to</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {clients.map((client) => (
                <tr key={client.id} style={client.isActive ? undefined : { opacity: 0.55 }}>
                  <td>
                    <strong>{client.name}</strong>
                    <div className="small muted">{client.clientId}</div>
                    {!client.isActive && <span className="chip">Switched off</span>}
                  </td>
                  <td>
                    {client.allowedRoles.length === 0
                      ? "Everyone with an account"
                      : client.allowedRoles
                          .map((r) => ROLES.find((x) => x.value === r)?.label ?? r)
                          .join(", ")}
                    <div className="small muted">
                      {client.trusted ? "Signs in without asking" : "Asks “Continue as…” first"}
                      {" · "}
                      {client.confidential ? "has a secret" : "no secret (PKCE only)"}
                    </div>
                  </td>
                  <td className="small muted">
                    {client.redirectUris.map((uri) => (
                      <div key={uri}>{uri}</div>
                    ))}
                  </td>
                  <td className="num" style={{ whiteSpace: "nowrap" }}>
                    <button className="ghost small" onClick={() => setEditing(client)}>
                      Edit
                    </button>
                    <button className="ghost small" onClick={() => void newSecret(client)}>
                      New secret
                    </button>
                    <button className="ghost small" onClick={() => void signOutEveryone(client)}>
                      Sign everyone out
                    </button>
                    <button
                      className="ghost small"
                      onClick={() => void patch(client, { isActive: !client.isActive })}
                    >
                      {client.isActive ? "Switch off" : "Switch on"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <AppDialog
          client={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onDone={(clientSecret, appName) => {
            setEditing(null);
            reload();
            if (clientSecret) setSecret({ app: appName, value: clientSecret });
          }}
        />
      )}

      {secret && (
        <Dialog
          title={`Secret for ${secret.app}`}
          onClose={() => setSecret(null)}
          footer={<button onClick={() => setSecret(null)}>I've saved it</button>}
        >
          <div className="notice warn" style={{ marginBottom: 12 }}>
            Copy this now. It is shown once and cannot be looked up again — only replaced.
          </div>
          <input readOnly value={secret.value} onFocus={(e) => e.currentTarget.select()} />
          <div className="small muted" style={{ marginTop: 8 }}>
            Keep it on the app's server only — never in browser or phone code.
          </div>
        </Dialog>
      )}
    </div>
  );
}

function AppDialog({
  client,
  onClose,
  onDone,
}: {
  client: AppClient | null;
  onClose: () => void;
  onDone: (secret: string | undefined, name: string) => void;
}) {
  const [name, setName] = useState(client?.name ?? "");
  const [clientId, setClientId] = useState(client?.clientId ?? "");
  const [uris, setUris] = useState((client?.redirectUris ?? []).join("\n"));
  const [roles, setRoles] = useState<Role[]>(client?.allowedRoles ?? []);
  const [trusted, setTrusted] = useState(client?.trusted ?? false);
  const [confidential, setConfidential] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const redirectUris = uris
      .split(/\s+/)
      .map((u) => u.trim())
      .filter(Boolean);
    try {
      if (client) {
        await api(`/oauth-clients/${client.id}`, {
          method: "PATCH",
          body: { name, redirectUris, allowedRoles: roles, trusted },
        });
        onDone(undefined, name);
      } else {
        const result = await api<{ clientSecret?: string }>("/oauth-clients", {
          method: "POST",
          body: { clientId, name, redirectUris, allowedRoles: roles, trusted, confidential },
        });
        onDone(result.clientSecret, name);
      }
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={client ? `Edit ${client.name}` : "Add an app"}
      onClose={onClose}
      footer={
        <>
          <button className="secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="app-form" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <form id="app-form" onSubmit={submit}>
        {error && (
          <div className="notice error" style={{ marginBottom: 12 }}>
            {error}
          </div>
        )}
        <Field label="Name" hint="What people see on the sign-in screen.">
          <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="Photo Album" />
        </Field>
        {!client && (
          <Field
            label="App ID"
            hint="What the app calls itself when it asks for sign-in. Lower-case, no spaces. Cannot be changed later."
          >
            <input
              value={clientId}
              onChange={(e) => setClientId(e.target.value.toLowerCase())}
              required
              autoCapitalize="none"
              placeholder="photo-album"
            />
          </Field>
        )}
        <Field
          label="Return addresses"
          hint="One per line, exactly as the app uses them (https://…/callback). People are only ever sent back to these."
        >
          <textarea rows={3} value={uris} onChange={(e) => setUris(e.target.value)} required />
        </Field>
        <Field label="Who can use it" hint="Leave all unticked to allow everyone with an account.">
          <div className="row" style={{ gap: 14, flexWrap: "wrap" }}>
            {ROLES.map((role) => (
              <label key={role.value} className="row" style={{ gap: 6, margin: 0 }}>
                <input
                  type="checkbox"
                  style={{ width: "auto" }}
                  checked={roles.includes(role.value)}
                  onChange={(e) =>
                    setRoles(
                      e.target.checked ? [...roles, role.value] : roles.filter((r) => r !== role.value),
                    )
                  }
                />
                {role.label}
              </label>
            ))}
          </div>
        </Field>
        <label className="row" style={{ gap: 6 }}>
          <input
            type="checkbox"
            style={{ width: "auto" }}
            checked={trusted}
            onChange={(e) => setTrusted(e.target.checked)}
          />
          Sign people in without the “Continue as…” screen (for school-run apps)
        </label>
        {!client && (
          <label className="row" style={{ gap: 6 }}>
            <input
              type="checkbox"
              style={{ width: "auto" }}
              checked={confidential}
              onChange={(e) => setConfidential(e.target.checked)}
            />
            The app has a server that can keep a secret (recommended)
          </label>
        )}
      </form>
    </Dialog>
  );
}
