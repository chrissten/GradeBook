import { useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, download } from "../api/client";
import type { Gradebook, ImportPreview } from "../api/types";
import { errorMessage, useAsync, useToast } from "../components/common";
import { GradebookHeader } from "../components/GradebookHeader";

/// Upload, look, then commit. The preview is the point of the screen: a
/// spreadsheet quietly overwriting a term of marks is the failure worth spending
/// a whole step to prevent.
export function ImportGrades() {
  const { gradebookId } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const fileInput = useRef<HTMLInputElement>(null);

  const gradebook = useAsync(
    () => api<{ gradebook: Gradebook }>(`/gradebooks/${gradebookId}`).then((r) => r.gradebook),
    [gradebookId],
  );
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      setPreview(await api<ImportPreview>(`/gradebooks/${gradebookId}/imports`, { formData: form }));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!preview) return;
    setBusy(true);
    try {
      const result = await api<{ written: number; skipped: number }>(
        `/imports/${preview.batch.id}/commit`,
        { method: "POST", body: {} },
      );
      toast.show(
        `Wrote ${result.written} marks${result.skipped ? `, skipped ${result.skipped}` : ""}.`,
      );
      navigate(`/gradebooks/${gradebookId}`);
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
      setBusy(false);
    }
  }

  async function cancel() {
    if (preview) await api(`/imports/${preview.batch.id}/cancel`, { method: "POST" }).catch(() => {});
    setPreview(null);
  }

  const readable = preview ? preview.summary.marks : 0;

  return (
    <div className="stack">
      {gradebook.data && (
        <GradebookHeader
          gradebook={gradebook.data}
          subtitle="Bulk upload · fill in the class spreadsheet, then check it here before anything changes"
          actions={
            <button
              className="secondary"
              onClick={() =>
                download(`/gradebooks/${gradebookId}/imports/template.xlsx`, "gradebook.xlsx")
              }
            >
              Download the class spreadsheet
            </button>
          }
        />
      )}

      {error && <div className="notice error">{error}</div>}

      {!preview && (
        <div className="card">
          <h2>Upload a spreadsheet</h2>
          <p className="small muted">
            The first column names the student — a student number, &ldquo;Last, First&rdquo;, or
            &ldquo;First Last&rdquo;. Every other column header is matched to an assignment by name.
            A cell holds either points or one of your grade codes; a blank cell is left alone, and a
            dash clears the mark. Nothing is written until you have looked at the preview.
          </p>
          <input
            ref={fileInput}
            type="file"
            accept=".xlsx,.xlsm,.csv"
            style={{ display: "none" }}
            onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
          />
          <button onClick={() => fileInput.current?.click()} disabled={busy}>
            {busy ? "Reading…" : "Choose a file"}
          </button>
        </div>
      )}

      {preview && (
        <>
          <div className="card">
            <div className="row spread wrap">
              <div>
                <h2 style={{ marginBottom: 2 }}>{preview.batch.fileName}</h2>
                <div className="small muted">
                  {preview.summary.rows} rows · {readable} marks to write ·{" "}
                  {preview.summary.warnings} warnings · {preview.summary.errors} rows with problems
                </div>
              </div>
              <div className="row">
                <button className="secondary" onClick={cancel} disabled={busy}>
                  Throw it away
                </button>
                <button onClick={commit} disabled={busy || readable === 0}>
                  {busy ? "Writing…" : `Write ${readable} marks`}
                </button>
              </div>
            </div>

            {preview.unmatchedColumns.length > 0 && (
              <div className="notice warn" style={{ marginTop: 12 }}>
                No assignment matches {preview.unmatchedColumns.map((c) => `"${c}"`).join(", ")}.
                Those columns will be skipped — rename the column, or add the assignment first.
              </div>
            )}
          </div>

          <div className="card">
            <table className="list">
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Student</th>
                  <th>Marks</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr key={row.rowNumber}>
                    <td className="muted num">{row.rowNumber}</td>
                    <td>
                      {row.studentLabel}
                      {row.status === "ERROR" && (
                        <div className="small" style={{ color: "var(--missing)" }}>
                          {row.message}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="row wrap" style={{ gap: 6 }}>
                        {row.marks.map((mark, index) => (
                          <span
                            key={`${mark.assignmentName}-${index}`}
                            className={`chip ${mark.status === "ERROR" ? "missing" : ""}`}
                            title={mark.message ?? undefined}
                          >
                            {mark.assignmentName}: {mark.value}
                            {mark.previous !== null && mark.previous !== mark.value && (
                              <em className="muted"> (was {mark.previous})</em>
                            )}
                          </span>
                        ))}
                        {row.marks.length === 0 && <span className="small muted">nothing to write</span>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
