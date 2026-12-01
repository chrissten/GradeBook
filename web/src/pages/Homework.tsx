import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { Empty, Spinner, errorMessage, useAsync, useToast } from "../components/common";

interface HomeworkFile {
  name: string;
  size: number;
  contentType: string;
}

interface Submission {
  id: string;
  classId: string;
  className: string;
  assignmentId: string | null;
  /// The assignment's ID as it was when the work was handed in.
  assignmentCode: string | null;
  studentName: string;
  /// Whether the typed name was exactly a child enrolled in the class.
  studentMatched: boolean;
  assignment: string | null;
  note: string | null;
  files: HomeworkFile[];
  createdAt: string;
  completedAt: string | null;
}

interface HomeworkResponse {
  classes: { id: string; name: string }[];
  assignment: { id: string; name: string; code: string | null } | null;
  submissions: Submission[];
  hasMore: boolean;
  openCount: number;
  completedCount: number;
}

function humanSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/// Everything students have handed in through the public dropbox page, for the
/// classes this teacher teaches. Files are never linked directly: each click asks
/// the API for a link that lives a few minutes, so homework stays viewable for as
/// long as the teacher can sign in.
///
/// A teacher ticks a submission "completed" once it is dealt with, and it leaves the
/// default view. Nothing is deleted: "Show completed" brings it all back.
export function Homework() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const classId = params.get("classId") ?? "";
  const assignmentId = params.get("assignmentId") ?? "";
  const showAll = params.get("show") === "all";
  const [version, setVersion] = useState(0);

  function setParam(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next, { replace: true });
  }

  const { data, loading, error } = useAsync(() => {
    const query = new URLSearchParams();
    if (classId) query.set("classId", classId);
    if (assignmentId) query.set("assignmentId", assignmentId);
    if (showAll) query.set("show", "all");
    const text = query.toString();
    return api<HomeworkResponse>(`/homework${text ? `?${text}` : ""}`);
  }, [classId, assignmentId, showAll, version]);

  async function open(submission: Submission, index: number, download: boolean) {
    // Opened before the request so a phone's pop-up blocker sees a click, not a
    // tab that appears later on its own.
    const tab = download ? null : window.open("", "_blank");
    try {
      const { url } = await api<{ url: string }>(
        `/homework/${submission.id}/files/${index}/link${download ? "?download=true" : ""}`,
      );
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else {
        const link = document.createElement("a");
        link.href = url;
        link.click();
      }
    } catch (caught) {
      tab?.close();
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function complete(submission: Submission, completed: boolean) {
    try {
      await api(`/homework/${submission.id}`, { method: "PATCH", body: { completed } });
      setVersion((v) => v + 1);
      toast.show(completed ? "Marked completed." : "Back in your list.");
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function remove(submission: Submission) {
    const what = `${submission.studentName}'s homework for ${submission.className}${
      submission.assignment ? ` (${submission.assignment})` : ""
    }`;
    if (
      !confirm(
        `Delete ${what}?

Its files are removed too, and this cannot be undone. ` +
          `If you are only finished with it, tick Completed instead.`,
      )
    ) {
      return;
    }
    try {
      await api(`/homework/${submission.id}`, { method: "DELETE" });
      setVersion((v) => v + 1);
      toast.show("Deleted.");
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  if (loading && !data) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;

  const submissions = data?.submissions ?? [];
  const classes = data?.classes ?? [];
  const open_ = data?.openCount ?? 0;
  const done = data?.completedCount ?? 0;

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">Homework</div>
          <h1>
            {open_} to review
            {done > 0 && <span className="muted small"> · {done} completed</span>}
          </h1>
          <div className="small muted">
            Work students handed in through the homework dropbox, newest first. You are also
            emailed each time something arrives. Tick <strong>Completed</strong> once you have
            dealt with something to take it off this list.
          </div>
        </div>
        <div className="row" style={{ flexWrap: "wrap" }}>
          {classes.length > 1 && (
            <>
              <label style={{ margin: 0 }}>Class</label>
              <select
                style={{ width: 220 }}
                value={classId}
                onChange={(e) => setParam("classId", e.target.value)}
              >
                <option value="">All my classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </>
          )}
          <label className="row small" style={{ gap: 6, margin: 0 }}>
            <input
              type="checkbox"
              style={{ width: "auto" }}
              checked={showAll}
              onChange={(e) => setParam("show", e.target.checked ? "all" : "")}
            />
            Show completed
          </label>
        </div>
      </div>

      {assignmentId && (
        <div className="notice">
          Showing only <strong>{data?.assignment?.name ?? "one assignment"}</strong>.{" "}
          <button className="ghost small" onClick={() => setParam("assignmentId", "")}>
            Show everything
          </button>
        </div>
      )}

      {submissions.length === 0 ? (
        <div className="card">
          <Empty title={!showAll && done > 0 ? "All caught up" : "No homework yet"}>
            {!showAll && done > 0 ? (
              <>
                Everything is marked completed.{" "}
                <button className="ghost small" onClick={() => setParam("show", "all")}>
                  Show completed
                </button>
              </>
            ) : (
              <>
                When a student hands work in at <strong>/dropbox</strong> for one of your classes,
                it appears here.
              </>
            )}
          </Empty>
        </div>
      ) : (
        <div className="card">
          <table className="list">
            <thead>
              <tr>
                <th>Completed</th>
                <th>Handed in</th>
                <th>Student</th>
                <th>Class / assignment</th>
                <th>Files</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {submissions.map((submission) => (
                <tr key={submission.id} style={submission.completedAt ? { opacity: 0.6 } : undefined}>
                  <td>
                    <input
                      type="checkbox"
                      style={{ width: "auto" }}
                      checked={submission.completedAt !== null}
                      aria-label={`Completed: ${submission.studentName}, ${submission.className}`}
                      title={
                        submission.completedAt
                          ? `Completed ${new Date(submission.completedAt).toLocaleDateString()}`
                          : "Tick when you have dealt with this"
                      }
                      onChange={(e) => complete(submission, e.target.checked)}
                    />
                  </td>
                  <td className="muted" style={{ whiteSpace: "nowrap" }}>
                    {new Date(submission.createdAt).toLocaleDateString()}
                    <div className="small">
                      {new Date(submission.createdAt).toLocaleTimeString([], {
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </div>
                  </td>
                  <td>
                    {submission.studentName}
                    {!submission.studentMatched && (
                      <div
                        className="small"
                        style={{ color: "var(--error, #b42318)" }}
                        title="Names are typed on a public page and must match the class list exactly (capitals and spacing aside)."
                      >
                        Not on the class list
                      </div>
                    )}
                  </td>
                  <td>
                    {submission.className}
                    {submission.assignment && (
                      <div className="small muted">{submission.assignment}</div>
                    )}
                    {submission.assignmentCode && (
                      <div className="small muted" style={{ fontFamily: "ui-monospace, monospace" }}>
                        {submission.assignmentCode}
                      </div>
                    )}
                    {submission.note && (
                      <div className="small muted" style={{ whiteSpace: "pre-wrap" }}>
                        “{submission.note}”
                      </div>
                    )}
                  </td>
                  <td>
                    {submission.files.map((file, index) => (
                      <div className="row" style={{ gap: 8 }} key={index}>
                        <button
                          className="ghost small"
                          style={{ textDecoration: "underline" }}
                          onClick={() => open(submission, index, false)}
                        >
                          {file.name}
                        </button>
                        <span className="small muted">{humanSize(file.size)}</span>
                        <button
                          className="ghost small"
                          aria-label={`Download ${file.name}`}
                          onClick={() => open(submission, index, true)}
                        >
                          Download
                        </button>
                      </div>
                    ))}
                  </td>
                  <td>
                    <button
                      className="ghost small"
                      style={{ color: "var(--error, #b42318)" }}
                      aria-label={`Delete ${submission.studentName}'s submission`}
                      onClick={() => remove(submission)}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
