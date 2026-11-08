import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import type { ExcuseRequest } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { accessFor } from "../auth/roles";
import { Empty, Spinner, errorMessage, useAsync, useToast } from "../components/common";

const STATUS_LABEL: Record<ExcuseRequest["status"], string> = {
  PENDING: "Waiting",
  APPROVED: "Approved",
  DENIED: "Denied",
  CANCELLED: "Withdrawn",
};

const when = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/// Excused is the one mark a teacher cannot give alone. A teacher who picks it in
/// the grid files a request; it lands here for an administrator to approve or
/// deny, and here too the teacher sees what became of it.
export function Excuses() {
  const toast = useToast();
  const { user } = useAuth();
  const { isAdmin } = accessFor(user);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const { data, loading, error, reload } = useAsync(
    () => api<{ requests: ExcuseRequest[]; pending: number }>("/excuse-requests"),
    [],
  );

  async function decide(request: ExcuseRequest, action: "approve" | "deny" | "cancel") {
    setBusy(request.id);
    try {
      await api(`/excuse-requests/${request.id}/${action}`, {
        method: "POST",
        body: action === "cancel" ? undefined : { note: notes[request.id]?.trim() || null },
      });
      toast.show(
        action === "approve"
          ? `${request.studentName} is excused from ${request.assignmentName}.`
          : action === "deny"
            ? "Request denied."
            : "Request withdrawn.",
      );
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    } finally {
      setBusy(null);
    }
  }

  if (loading) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;

  const requests = data?.requests ?? [];
  const waiting = requests.filter((r) => r.status === "PENDING");
  const decided = requests.filter((r) => r.status !== "PENDING");

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">Excuses</div>
          <h1>
            {waiting.length} {waiting.length === 1 ? "request is" : "requests are"} waiting
          </h1>
          <div className="small muted">
            {isAdmin
              ? "A teacher asks; you decide. Approving leaves the work out of the student's average and records you as the one who approved it."
              : "Excused work needs an administrator's approval. The mark stays as it was until they decide."}
          </div>
        </div>
      </div>

      {requests.length === 0 ? (
        <Empty title="No excuse requests">
          {isAdmin
            ? "When a teacher asks to excuse a student from an assignment, it will appear here."
            : "Type EX in a grade cell to ask for an excuse."}
        </Empty>
      ) : (
        <>
          {waiting.length > 0 && (
            <div className="card">
              <table className="list">
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Assignment</th>
                    <th>Why</th>
                    <th>{isAdmin ? "Asked by" : "Asked"}</th>
                    <th style={{ minWidth: 260 }}>{isAdmin ? "Decision" : ""}</th>
                  </tr>
                </thead>
                <tbody>
                  {waiting.map((r) => (
                    <tr key={r.id}>
                      <td>{r.studentName}</td>
                      <td>
                        <Link to={`/gradebooks/${r.gradebookId}`}>{r.assignmentName}</Link>
                        <div className="small muted">{r.className ?? r.gradebookName}</div>
                      </td>
                      <td style={{ maxWidth: 320 }}>{r.reason ?? <span className="muted">No reason given</span>}</td>
                      <td>
                        {isAdmin ? r.requestedByName : "Waiting"}
                        <div className="small muted">{when(r.requestedAt)}</div>
                      </td>
                      <td>
                        {isAdmin ? (
                          <div className="stack" style={{ gap: 6 }}>
                            <input
                              placeholder="Note to the teacher (optional)"
                              value={notes[r.id] ?? ""}
                              onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))}
                            />
                            <div className="row">
                              <button disabled={busy === r.id} onClick={() => decide(r, "approve")}>
                                Approve
                              </button>
                              <button
                                className="secondary"
                                disabled={busy === r.id}
                                onClick={() => decide(r, "deny")}
                              >
                                Deny
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            className="ghost small"
                            disabled={busy === r.id}
                            onClick={() => decide(r, "cancel")}
                          >
                            Withdraw
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {decided.length > 0 && (
            <div className="card">
              <h2>Decided</h2>
              <table className="list">
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Assignment</th>
                    <th>Outcome</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {decided.map((r) => (
                    <tr key={r.id}>
                      <td>{r.studentName}</td>
                      <td>
                        <Link to={`/gradebooks/${r.gradebookId}`}>{r.assignmentName}</Link>
                        <div className="small muted">{r.className ?? r.gradebookName}</div>
                      </td>
                      <td>
                        {STATUS_LABEL[r.status]}
                        <div className="small muted">
                          {r.decidedByName ? `${r.decidedByName}, ` : ""}
                          {r.decidedAt ? when(r.decidedAt) : ""}
                        </div>
                      </td>
                      <td>{r.decisionNote ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
