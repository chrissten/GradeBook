import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api/client";
import type { FinalGrade, Gradebook } from "../api/types";
import { Spinner, errorMessage, percent, useAsync, useToast } from "../components/common";

/// Closing out a term — SchoolCues calls it "Setup Final Grade / Remarks".
///
/// The calculated grade stays on the left and is never edited. An override sits
/// beside it and only takes effect when a teacher deliberately types one, with a
/// reason; that way "the arithmetic said 79.4" and "I gave her a B" remain two
/// separate, legible facts a year from now.
export function FinalGrades() {
  const { gradebookId } = useParams();
  const toast = useToast();
  const [saving, setSaving] = useState<string | null>(null);

  const { data, loading, error, reload } = useAsync(async () => {
    const [detail, finals] = await Promise.all([
      api<{ gradebook: Gradebook }>(`/gradebooks/${gradebookId}`),
      api<{ finalGrades: FinalGrade[] }>(`/gradebooks/${gradebookId}/final-grades`),
    ]);
    return { gradebook: detail.gradebook, finalGrades: finals.finalGrades };
  }, [gradebookId]);

  if (loading) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;
  if (!data) return null;

  async function save(studentId: string, patch: Partial<FinalGrade>) {
    setSaving(studentId);
    try {
      await api(`/gradebooks/${gradebookId}/final-grades/${studentId}`, {
        method: "PUT",
        body: patch,
      });
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    } finally {
      setSaving(null);
    }
  }

  async function releaseAll(isReleased: boolean) {
    try {
      const result = await api<{ released: number }>(
        `/gradebooks/${gradebookId}/final-grades/release`,
        { method: "POST", body: { isReleased } },
      );
      toast.show(
        isReleased
          ? `Released ${result.released} final grades to families.`
          : `Pulled ${result.released} back from families.`,
      );
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  const released = data.finalGrades.filter((f) => f.isReleased).length;
  const withRemarks = data.finalGrades.filter((f) => f.remark?.trim()).length;

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">
            <Link to={`/gradebooks/${gradebookId}`}>{data.gradebook.name}</Link>
          </div>
          <h1>Final grades and remarks</h1>
          <div className="small muted">
            {withRemarks} of {data.finalGrades.length} have a remark · {released} released to
            families
          </div>
        </div>
        <div className="row wrap">
          <button className="secondary" onClick={() => releaseAll(false)} disabled={released === 0}>
            Unrelease
          </button>
          <button onClick={() => releaseAll(true)}>Release to families</button>
        </div>
      </div>

      {!data.gradebook.publishGrades && (
        <div className="notice warn">
          This gradebook is not published, so families see nothing from it yet — releasing final
          grades here will not change that on its own.
        </div>
      )}

      <div className="card">
        <table className="list finals">
          <thead>
            <tr>
              <th>Student</th>
              <th className="num">Calculated</th>
              <th className="num">Override</th>
              <th>Reason for the override</th>
              <th>Remark that goes home</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.finalGrades.map((final) => (
              <tr key={final.student.id}>
                <td>
                  <strong>{final.student.displayName}</strong>
                  {(final.calculated.pending > 0 || final.calculated.missing > 0) && (
                    <div className="small" style={{ marginTop: 2 }}>
                      {final.calculated.pending > 0 && (
                        <span className="chip pending">{final.calculated.pending} pending</span>
                      )}{" "}
                      {final.calculated.missing > 0 && (
                        <span className="chip missing">{final.calculated.missing} missing</span>
                      )}
                    </div>
                  )}
                </td>

                <td className="num">
                  <div className="gradecell">
                    <span
                      className={`pct ${
                        final.calculated.percent !== null && final.calculated.percent > 100
                          ? "over100"
                          : ""
                      }`}
                    >
                      {percent(final.calculated.percent)}
                    </span>
                    <span className="letter">{final.calculated.letter ?? ""}</span>
                  </div>
                </td>

                <td className="num" style={{ width: 120 }}>
                  <input
                    className="num"
                    inputMode="decimal"
                    placeholder="—"
                    defaultValue={final.overridePercent ?? ""}
                    onBlur={(e) => {
                      const raw = e.target.value.trim();
                      const value = raw === "" ? null : Number(raw);
                      if (value !== null && Number.isNaN(value)) return;
                      if (value === final.overridePercent) return;
                      save(final.student.id, { overridePercent: value });
                    }}
                  />
                </td>

                <td>
                  <input
                    placeholder={final.overridePercent === null ? "" : "Why?"}
                    defaultValue={final.overrideReason ?? ""}
                    onBlur={(e) =>
                      e.target.value !== (final.overrideReason ?? "") &&
                      save(final.student.id, { overrideReason: e.target.value || null })
                    }
                  />
                </td>

                <td style={{ minWidth: 280 }}>
                  <textarea
                    rows={2}
                    defaultValue={final.remark ?? ""}
                    placeholder="What the family should know."
                    onBlur={(e) =>
                      e.target.value !== (final.remark ?? "") &&
                      save(final.student.id, { remark: e.target.value || null })
                    }
                  />
                </td>

                <td className="num">
                  {saving === final.student.id ? (
                    <div className="spinner" />
                  ) : final.isReleased ? (
                    <span className="chip">Released</span>
                  ) : (
                    <span className="small muted">Draft</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="small muted">
        An override never changes a mark. The calculated column keeps showing what the work added
        up to, so a grade given for a reason stays distinguishable from a grade that was earned.
      </p>
    </div>
  );
}
