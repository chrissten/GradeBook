import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, download } from "../api/client";
import type { Assignment, Category, GradeCode, Gradebook, Grid, Score, Term } from "../api/types";
import { periodQuery, resolvePeriod, type PeriodChoice } from "../api/periods";
import { PeriodPicker } from "../components/PeriodPicker";
import { Dialog, Field, Spinner, errorMessage, percent, useToast } from "../components/common";
import { useAuth } from "../auth/AuthContext";
import { accessFor } from "../auth/roles";
import { AssignmentEditor } from "../components/AssignmentEditor";

const key = (assignmentId: string, studentId: string) => `${assignmentId}:${studentId}`;

/// How a mark is written into a cell, and how it reads back out. A number is
/// points; anything else is matched against the school's own codes, so a teacher
/// types "ABS" for absent and "MWP" for missing work without leaving the keyboard.
/// "on Dec 3", for a cell's tooltip.
function handedInWhen(iso: string) {
  return `on ${new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

function displayValue(score: Score | undefined) {
  if (!score) return "";
  if (score.points !== null) return score.isLate ? `${score.points}L` : String(score.points);
  return score.code ?? "";
}

/// SchoolCues completes a code as the teacher types — one letter fills the whole
/// mark — and these teachers have the habit in their fingers. Same affordance
/// here: a letter that can only mean one code becomes that code immediately.
/// Digits are left alone, because a number is a number.
function autocompleteCode(raw: string, codes: GradeCode[]) {
  const text = raw.trim();
  if (text === "" || /[0-9.]/.test(text)) return raw;

  const matches = codes.filter(
    (code) => code.isActive && code.code.toLowerCase().startsWith(text.toLowerCase()),
  );
  if (matches.length !== 1) return raw;
  return matches[0].code;
}

/// A number, a number with L after it for late work ("9L", "9 late"), or a code. The API reads
/// spreadsheet cells the same way.
function parseEntry(raw: string, codes: GradeCode[]) {
  const text = raw.trim();
  if (text === "") return { points: null, codeId: null, isLate: false };

  const late = /^(\d+(?:\.\d+)?)\s*(?:l|late)$/i.exec(text);
  if (late) return { points: Number(late[1]), codeId: null, isLate: true };

  const numeric = Number(text);
  if (!Number.isNaN(numeric) && text !== "-") return { points: numeric, codeId: null, isLate: false };

  const code = codes.find(
    (c) => c.code.toLowerCase() === text.toLowerCase() || c.label.toLowerCase() === text.toLowerCase(),
  );
  if (code) return { points: null, codeId: code.id, isLate: false };
  return null;
}

/// "Late: 9 less 10% = 8.1", for a late cell's tooltip.
function lateNote(points: number, latePenaltyPercent: number) {
  const counted = Math.round(points * (1 - latePenaltyPercent / 100) * 100) / 100;
  return `Late: ${points} less the ${latePenaltyPercent}% late penalty = ${counted}`;
}

function cellClass(score: Score | undefined, codes: GradeCode[]) {
  if (!score) return "";
  if (score.points !== null) return score.isLate ? "late" : "";
  const code = codes.find((c) => c.id === score.codeId);
  if (!code) return "";
  if (code.treatment === "PENDING") return "code pending";
  if (code.treatment === "ZERO") return "code missing";
  return `code ${code.code === "ABS" ? "absent" : "excused"}`;
}

/// The mean mark on one assignment, counting the marks that actually count: a
/// number, or a code that stands for a zero. Excused, absent and pending marks
/// are left out, exactly as they are left out of a student's own average.
function assignmentAverage(
  assignment: Assignment,
  rows: Grid["rows"],
  codes: GradeCode[],
): number | null {
  const values: number[] = [];

  for (const row of rows) {
    const score = row.scores.find((s) => s.assignmentId === assignment.id);
    if (!score) continue;
    if (score.points !== null) {
      values.push(score.points);
      continue;
    }
    if (codes.find((c) => c.id === score.codeId)?.treatment === "ZERO") values.push(0);
  }

  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function classAverage(rows: Grid["rows"]): number | null {
  const graded = rows.map((r) => r.grade.percent).filter((p): p is number => p !== null);
  if (graded.length === 0) return null;
  return Math.round((graded.reduce((sum, p) => sum + p, 0) / graded.length) * 100) / 100;
}

export function GradebookGrid() {
  const { gradebookId } = useParams();
  const toast = useToast();
  const { user } = useAuth();
  const { isAdmin } = accessFor(user);

  const [gradebook, setGradebook] = useState<Gradebook | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [grid, setGrid] = useState<Grid | null>(null);
  const [codes, setCodes] = useState<GradeCode[]>([]);
  const [latePenaltyPercent, setLatePenaltyPercent] = useState(10);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /// A class is one gradebook for the whole year; this chooses how much of it to look at.
  const [choice, setChoice] = useState<PeriodChoice>({ scope: "year" });
  const [terms, setTerms] = useState<Term[]>([]);
  const period = resolvePeriod(choice, terms);
  const gridUrl = `/gradebooks/${gradebookId}/grid${periodQuery(period) ? `?${periodQuery(period)}` : ""}`;

  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<Record<string, "saving" | "error">>({});
  const [markRemaining, setMarkRemaining] = useState<Assignment | null>(null);
  const [editingAssignment, setEditingAssignment] = useState<Assignment | null>(null);
  /// A teacher who picks a code that needs an administrator's approval (Excused)
  /// is asked why first: the reason is what the administrator decides on.
  const [askReason, setAskReason] = useState<{
    assignmentId: string;
    studentId: string;
    raw: string;
    codeLabel: string;
  } | null>(null);

  const load = useCallback(async () => {
    try {
      const [detail, gridData, codeData, termData] = await Promise.all([
        api<{ gradebook: Gradebook; categories: Category[]; weightWarning: string | null }>(
          `/gradebooks/${gradebookId}`,
        ),
        api<Grid>(gridUrl),
        api<{ codes: GradeCode[]; latePenaltyPercent: number }>("/codes"),
        api<{ terms: Term[] }>("/terms").catch(() => ({ terms: [] as Term[] })),
      ]);
      setTerms(termData.terms);
      setGradebook(detail.gradebook);
      setCategories(detail.categories);
      setGrid(gridData);
      setCodes(codeData.codes);
      setLatePenaltyPercent(codeData.latePenaltyPercent);
      setError(null);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [gradebookId, gridUrl]);

  useEffect(() => {
    void load();
  }, [load]);

  // Totals are the server's answer, not the browser's guess, so the grid is
  // refreshed shortly after the last edit rather than on every keystroke.
  const refreshTimer = useRef<number | null>(null);
  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(() => {
      api<Grid>(gridUrl)
        .then(setGrid)
        .catch(() => {});
    }, 700);
  }, [gridUrl]);

  const scoreMap = useMemo(() => {
    const map = new Map<string, Score>();
    for (const row of grid?.rows ?? []) {
      for (const score of row.scores) map.set(key(score.assignmentId, score.studentId), score);
    }
    return map;
  }, [grid]);

  const excuseByCell = useMemo(() => {
    const map = new Map<string, NonNullable<Grid["excuseRequests"]>[number]>();
    for (const request of grid?.excuseRequests ?? []) {
      map.set(key(request.assignmentId, request.studentId), request);
    }
    return map;
  }, [grid]);

  /// Work a student has handed in that is not marked yet: a hand-in with no mark in the cell, or
  /// one that arrived after the mark was last changed (a late hand-in over MWP, say). Typing a
  /// mark clears it, because the new mark is newer than the hand-in; so does ticking the hand-in
  /// Completed on the Homework screen, for when the mark already given stands.
  const waitingByCell = useMemo(() => {
    const map = new Map<string, { count: number; lastHandedInAt: string; marked: boolean }>();
    for (const handIn of grid?.handIns ?? []) {
      const cellKey = key(handIn.assignmentId, handIn.studentId);
      const score = scoreMap.get(cellKey);
      const marked = !!score && (score.points !== null || score.codeId !== null);
      if (
        marked &&
        score &&
        (!handIn.lastOpenHandedInAt || new Date(score.updatedAt) >= new Date(handIn.lastOpenHandedInAt))
      ) {
        continue;
      }
      map.set(cellKey, { count: handIn.count, lastHandedInAt: handIn.lastHandedInAt, marked });
    }
    return map;
  }, [grid, scoreMap]);

  const studentNames = useMemo(
    () => new Map((grid?.rows ?? []).map((row) => [row.student.id, row.student.displayName])),
    [grid],
  );

  /// Who is waiting to be marked on each assignment, and how many each student has waiting.
  const waitingByAssignment = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const cellKey of waitingByCell.keys()) {
      const [assignmentId, studentId] = cellKey.split(":");
      const list = map.get(assignmentId) ?? [];
      list.push(studentNames.get(studentId) ?? "A student");
      map.set(assignmentId, list);
    }
    return map;
  }, [waitingByCell, studentNames]);

  const waitingByStudent = useMemo(() => {
    const map = new Map<string, number>();
    for (const cellKey of waitingByCell.keys()) {
      const studentId = cellKey.split(":")[1];
      map.set(studentId, (map.get(studentId) ?? 0) + 1);
    }
    return map;
  }, [waitingByCell]);

  /// "The work is in, I have not marked it yet." It changes no mark and no
  /// average — there is nothing recorded either way — but it puts the column in
  /// the teacher's queue and tells families their work arrived. Filling in the
  /// last mark clears it on the server.
  async function setPending(assignment: Assignment, isPending: boolean) {
    try {
      const updated = await api<Assignment>(`/assignments/${assignment.id}`, {
        method: "PATCH",
        body: { isPending },
      });
      setGrid((previous) =>
        previous
          ? {
              ...previous,
              assignments: previous.assignments.map((a) => (a.id === updated.id ? updated : a)),
            }
          : previous,
      );
      toast.show(isPending ? "Waiting to be marked." : "Out of the queue.");
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function save(assignmentId: string, studentId: string, raw: string, reason?: string) {
    const cellKey = key(assignmentId, studentId);
    const current = scoreMap.get(cellKey);
    if (raw.trim() === displayValue(current).trim()) {
      setDrafts((d) => {
        const next = { ...d };
        delete next[cellKey];
        return next;
      });
      return;
    }

    const parsed = parseEntry(raw, codes);
    if (!parsed) {
      setSaving((s) => ({ ...s, [cellKey]: "error" }));
      toast.show(`"${raw}" is neither a number, a late mark like 9L, nor one of your grade codes`, "bad");
      return;
    }

    // An excuse is a request until an administrator agrees, so ask for the reason
    // before sending it. An administrator's own excuse takes effect at once.
    const chosen = codes.find((c) => c.id === parsed.codeId);
    if (chosen?.requiresApproval && !isAdmin && reason === undefined) {
      setAskReason({ assignmentId, studentId, raw, codeLabel: `${chosen.code} — ${chosen.label}` });
      return;
    }

    setSaving((s) => ({ ...s, [cellKey]: "saving" }));
    try {
      const { excuseRequested, ...score } = await api<Score & { excuseRequested: boolean }>("/scores", {
        method: "PUT",
        body: { assignmentId, studentId, ...parsed, ...(reason ? { reason } : {}) },
      });
      if (excuseRequested) {
        toast.show(`${chosen?.code ?? "Excuse"} requested. An administrator needs to approve it.`);
      }

      setGrid((previous) => {
        if (!previous) return previous;
        return {
          ...previous,
          rows: previous.rows.map((row) =>
            row.student.id !== studentId
              ? row
              : {
                  ...row,
                  scores: [...row.scores.filter((s) => s.assignmentId !== assignmentId), score],
                },
          ),
        };
      });
      setDrafts((d) => {
        const next = { ...d };
        delete next[cellKey];
        return next;
      });
      setSaving((s) => {
        const next = { ...s };
        delete next[cellKey];
        return next;
      });
      scheduleRefresh();
    } catch (caught) {
      setSaving((s) => ({ ...s, [cellKey]: "error" }));
      toast.show(errorMessage(caught), "bad");
    }
  }

  /// Arrow keys, Enter and Tab move around the grid the way a spreadsheet does.
  function onCellKeyDown(
    event: React.KeyboardEvent<HTMLInputElement>,
    rowIndex: number,
    columnIndex: number,
  ) {
    const move = (dr: number, dc: number) => {
      event.preventDefault();
      const target = document.querySelector<HTMLInputElement>(
        `[data-cell="${rowIndex + dr}-${columnIndex + dc}"]`,
      );
      target?.focus();
      target?.select();
    };

    if (event.key === "ArrowDown" || event.key === "Enter") move(1, 0);
    else if (event.key === "ArrowUp") move(-1, 0);
    else if (event.key === "ArrowRight" && event.currentTarget.selectionStart === event.currentTarget.value.length)
      move(0, 1);
    else if (event.key === "ArrowLeft" && event.currentTarget.selectionStart === 0) move(0, -1);
    else if (event.key === "Escape") event.currentTarget.blur();
  }

  async function togglePublish() {
    if (!gradebook) return;
    try {
      const updated = await api<Gradebook>(`/gradebooks/${gradebook.id}`, {
        method: "PATCH",
        body: { publishGrades: !gradebook.publishGrades },
      });
      setGradebook(updated);
      toast.show(
        updated.publishGrades
          ? "Families can now see these grades."
          : "Hidden from families again.",
      );
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  if (loading) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;
  if (!grid || !gradebook) return null;

  const categoryById = new Map(categories.map((c) => [c.id, c]));

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">
            <Link to="/classes">Classes</Link>
            {gradebook.sectionName ? ` · ${gradebook.sectionName}` : ""}
          </div>
          <h1>{gradebook.name}</h1>
          <div className="small muted">
            {grid.rows.length} students · {grid.assignments.length} assignments{period.scope === "year" ? "" : ` in ${period.label}`} ·{" "}
            {gradebook.gradingMode === "WEIGHTED_CATEGORIES"
              ? categories.map((c) => `${c.name} ${c.weight}%`).join(" · ")
              : "Total points"}
          </div>
        </div>
        <div className="row wrap">
          <button className="secondary" onClick={togglePublish}>
            {gradebook.publishGrades ? "Unpublish from families" : "Publish to families"}
          </button>
          <Link className="btn secondary" to={`/gradebooks/${gradebook.id}/import`}>
            Bulk upload
          </Link>
          <button
            className="secondary"
            onClick={() =>
              download(
                `/reports/gradebooks/${gradebook.id}/grades.xlsx`,
                `${gradebook.name}.xlsx`,
              ).catch((caught) => toast.show(errorMessage(caught), "bad"))
            }
          >
            Export grades
          </button>
          <Link className="btn secondary" to={`/gradebooks/${gradebook.id}/final-grades`}>
            Final grades / remarks
          </Link>
          <Link className="btn" to={`/gradebooks/${gradebook.id}/setup`}>
            Set up
          </Link>
        </div>
      </div>

      <div className="card" style={{ padding: "10px 14px" }}>
        <PeriodPicker value={choice} terms={terms} onChange={setChoice} />
        {period.scope !== "year" && (
          <div className="small muted" style={{ marginTop: 6 }}>
            Showing only the work due in this stretch, and the grades add up over just that work. Work with no due date shows under
            the whole year.
          </div>
        )}
      </div>

      <div className="legend">
        <span className="muted">
          Type a number, or a letter — it completes to the code as you type.
        </span>
        <span>
          <b className="legend-late">9L</b> late: the {latePenaltyPercent}% late penalty comes off the points
        </span>
        {(grid?.handIns.length ?? 0) > 0 && (
          <span>
            <b className="legend-handed-in">in</b> handed in, not marked yet (hover for when)
          </span>
        )}
        {codes
          .filter((c) => c.isActive)
          .map((code) => (
            <span key={code.id}>
              <b style={{ color: code.color }}>{code.code}</b> {code.label}
              {code.treatment === "PENDING" && " · stays out of the average, chased in the queue"}
              {code.treatment === "ZERO" && " · counts as zero"}
              {code.treatment === "EXCLUDED" && " · left out of the average"}
            </span>
          ))}
      </div>

      {grid.assignments.length === 0 ? (
        <div className="card">
          <div className="empty">
            <h3>No assignments yet</h3>
            <div className="small">
              <Link to={`/gradebooks/${gradebook.id}/setup`}>Set the gradebook up</Link> — preload a
              term of work with its weights, or copy it in from another gradebook.
            </div>
          </div>
        </div>
      ) : (
        <div className="gridwrap">
          <table className="grid">
            <thead>
              <tr>
                <th className="sticky-name">Student</th>
                <th className="sticky-grade num">Grade</th>
                {grid.assignments.map((assignment) => {
                  const category = assignment.categoryId
                    ? categoryById.get(assignment.categoryId)
                    : undefined;
                  return (
                    <th key={assignment.id}>
                      {category && (
                        <div className="cat" style={{ color: category.color }}>
                          {category.name}
                        </div>
                      )}
                      <div>{assignment.name}</div>
                      <div className="pts">
                        {assignment.isExtraCredit
                          ? "extra credit"
                          : `${assignment.pointsPossible} pts`}
                        {assignment.status === "DRAFT" && " · draft"}
                      </div>
                      {(waitingByAssignment.get(assignment.id)?.length ?? 0) > 0 ? (
                        <div
                          className="chip handed-in"
                          style={{ marginBottom: 4 }}
                          title={`Handed in, not marked yet: ${waitingByAssignment.get(assignment.id)!.join(", ")}`}
                        >
                          {waitingByAssignment.get(assignment.id)!.length} handed in · not marked
                        </div>
                      ) : (
                        assignment.isPending && (
                          <div className="chip pending" style={{ marginBottom: 4 }}>
                            handed in · not marked
                          </div>
                        )
                      )}
                      {(assignment.homeworkCount ?? 0) > 0 && (
                        <div className="small" style={{ marginBottom: 4 }}>
                          <Link to={`/homework?assignmentId=${assignment.id}`}>
                            {assignment.homeworkCount} in the dropbox
                          </Link>
                        </div>
                      )}
                      <div className="row" style={{ gap: 2 }}>
                        <button
                          className="ghost small"
                          style={{ padding: "2px 4px", fontSize: "0.72rem" }}
                          title="Change its name, points, weight, dates or status"
                          aria-label={`Edit ${assignment.name}`}
                          onClick={() => setEditingAssignment(assignment)}
                        >
                          Edit
                        </button>
                        <button
                          className="ghost small"
                          style={{ padding: "2px 4px", fontSize: "0.72rem" }}
                          onClick={() => setMarkRemaining(assignment)}
                        >
                          Mark remaining…
                        </button>
                        <button
                          className="ghost small"
                          style={{ padding: "2px 4px", fontSize: "0.72rem" }}
                          title={
                            assignment.isPending
                              ? "Take it out of the queue of work waiting to be marked"
                              : "The work is in and waiting to be marked"
                          }
                          onClick={() => setPending(assignment, !assignment.isPending)}
                        >
                          {assignment.isPending ? "Not waiting" : "Handed in"}
                        </button>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {grid.rows.map((row, rowIndex) => (
                <tr key={row.student.id}>
                  <td className="sticky-name">
                    {row.student.displayName}
                    {(row.grade.pending > 0 || row.grade.missing > 0 || waitingByStudent.has(row.student.id)) && (
                      <div className="small" style={{ marginTop: 2 }}>
                        {waitingByStudent.has(row.student.id) && (
                          <span className="chip handed-in">
                            {waitingByStudent.get(row.student.id)} handed in
                          </span>
                        )}{" "}
                        {row.grade.pending > 0 && (
                          <span className="chip pending">{row.grade.pending} pending</span>
                        )}{" "}
                        {row.grade.missing > 0 && (
                          <span className="chip missing">{row.grade.missing} missing</span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="sticky-grade">
                    <div className="gradecell">
                      <span
                        className={`pct ${row.grade.percent !== null && row.grade.percent > 100 ? "over100" : ""}`}
                      >
                        {percent(row.grade.percent)}
                      </span>
                      <span className="letter">{row.grade.letter ?? ""}</span>
                    </div>
                  </td>
                  {grid.assignments.map((assignment, columnIndex) => {
                    const cellKey = key(assignment.id, row.student.id);
                    const score = scoreMap.get(cellKey);
                    const state = saving[cellKey];
                    const requested = excuseByCell.get(cellKey);
                    const waiting = waitingByCell.get(cellKey);
                    return (
                      <td key={assignment.id} className={waiting ? "handed-in" : undefined}>
                        <input
                          className={`cell ${cellClass(score, codes)} ${state ?? ""} ${requested ? "excuse-requested" : ""} ${waiting && !waiting.marked ? "handed-in" : ""}`}
                          placeholder={requested ? `${requested.code}?` : waiting ? "in" : undefined}
                          data-cell={`${rowIndex}-${columnIndex}`}
                          value={drafts[cellKey] ?? displayValue(score)}
                          onChange={(e) =>
                            setDrafts((d) => ({
                              ...d,
                              [cellKey]: autocompleteCode(e.target.value, codes),
                            }))
                          }
                          onFocus={(e) => e.currentTarget.select()}
                          onBlur={(e) => save(assignment.id, row.student.id, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") e.currentTarget.blur();
                            onCellKeyDown(e, rowIndex, columnIndex);
                          }}
                          title={
                            requested
                              ? `${requested.code} requested, waiting for an administrator${requested.reason ? `: ${requested.reason}` : ""}`
                              : waiting
                                ? `${waiting.marked ? "Handed in again" : "Handed in"} ${handedInWhen(waiting.lastHandedInAt)}${waiting.count > 1 ? ` (${waiting.count} hand-ins)` : ""}, ${waiting.marked ? "after this mark was given. Change the mark, or tick the hand-in Completed on the Homework screen if it stands" : "not marked yet"}${score?.comment ? `\n${score.comment}` : ""}`
                                : [
                                    score?.isLate && score.points !== null ? lateNote(score.points, latePenaltyPercent) : null,
                                    score?.comment ?? null,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ") || undefined
                          }
                          aria-label={`${row.student.displayName} — ${assignment.name}`}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className="sticky-name">
                  <strong>Class average</strong>
                </td>
                <td className="sticky-grade">
                  <div className="gradecell">
                    <span className="pct">{percent(classAverage(grid.rows))}</span>
                  </div>
                </td>
                {grid.assignments.map((assignment) => {
                  const mean = assignmentAverage(assignment, grid.rows, codes);
                  return (
                    <td key={assignment.id}>
                      <div className="cell footer-mean">
                        {mean === null ? "—" : mean.toFixed(1)}
                      </div>
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {askReason && (
        <ExcuseReasonDialog
          codeLabel={askReason.codeLabel}
          onClose={() => {
            const cellKey = key(askReason.assignmentId, askReason.studentId);
            setDrafts((d) => {
              const next = { ...d };
              delete next[cellKey];
              return next;
            });
            setAskReason(null);
          }}
          onSend={(reason) => {
            const { assignmentId, studentId, raw } = askReason;
            setAskReason(null);
            void save(assignmentId, studentId, raw, reason);
          }}
        />
      )}

      {editingAssignment && (
        <AssignmentEditor
          gradebookId={gradebook.id}
          classId={gradebook.sectionId}
          categories={categories}
          assignment={editingAssignment}
          onClose={() => setEditingAssignment(null)}
          onSaved={() => {
            setEditingAssignment(null);
            void load();
          }}
        />
      )}

      {markRemaining && (
        <MarkRemainingDialog
          assignment={markRemaining}
          codes={codes}
          onClose={() => setMarkRemaining(null)}
          onDone={() => {
            setMarkRemaining(null);
            void load();
          }}
        />
      )}
    </div>
  );
}

/// The end-of-collection sweep: everyone with nothing recorded becomes Missing —
/// or Pending, when the work is coming but has not arrived.
function MarkRemainingDialog({
  assignment,
  codes,
  onClose,
  onDone,
}: {
  assignment: Assignment;
  codes: GradeCode[];
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [codeId, setCodeId] = useState(codes.find((c) => c.code === "MWP")?.id ?? codes[0]?.id ?? "");
  const [busy, setBusy] = useState(false);

  async function apply() {
    setBusy(true);
    try {
      const result = await api<{ marked: number; excuseRequests: number }>(
        `/assignments/${assignment.id}/mark-remaining`,
        { method: "POST", body: { codeId } },
      );
      toast.show(
        result.excuseRequests > 0
          ? `${result.excuseRequests} excuse ${result.excuseRequests === 1 ? "request" : "requests"} sent to an administrator.`
          : result.marked === 0
            ? "Everyone already has a mark on that one."
            : `Marked ${result.marked} students.`,
      );
      onDone();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Mark remaining — ${assignment.name}`}
      onClose={onClose}
      footer={
        <>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button onClick={apply} disabled={busy}>
            {busy ? "Marking…" : "Mark them"}
          </button>
        </>
      }
    >
      <p className="small muted">
        Every student with nothing recorded on this assignment gets this code. Students who already
        have a mark are left exactly as they are.
      </p>
      {codes.find((c) => c.id === codeId)?.requiresApproval && (
        <p className="small muted">
          This code needs an administrator's approval, so each student becomes a request instead of a
          mark.
        </p>
      )}
      <select value={codeId} onChange={(e) => setCodeId(e.target.value)}>
        {codes
          .filter((c) => c.isActive)
          .map((code) => (
            <option key={code.id} value={code.id}>
              {code.code} — {code.label}
            </option>
          ))}
      </select>
    </Dialog>
  );
}

/// Excused is the one mark a teacher cannot give alone. This is the "why" that goes
/// to the administrator with the request.
function ExcuseReasonDialog({
  codeLabel,
  onClose,
  onSend,
}: {
  codeLabel: string;
  onClose: () => void;
  onSend: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");

  return (
    <Dialog
      title="Request an excuse"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button onClick={() => onSend(reason.trim())} disabled={reason.trim() === ""}>
            Send to an administrator
          </button>
        </>
      }
    >
      <p className="small muted">
        <b>{codeLabel}</b> needs an administrator's approval. The mark stays as it is until they
        decide, and you will be told what they said.
      </p>
      <Field label="Extenuating circumstances" hint="What the administrator needs to know to approve it.">
        <textarea
          autoFocus
          rows={4}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={2000}
        />
      </Field>
    </Dialog>
  );
}
