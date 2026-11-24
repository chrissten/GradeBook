import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api/client";
import type { Assignment, Category, Gradebook, PlanRole } from "../api/types";
import { Dialog, Field, Spinner, errorMessage, useAsync, useToast } from "../components/common";
import { dayOnly } from "../api/calendar";

export function GradebookSetup() {
  const { gradebookId } = useParams();
  const toast = useToast();
  const [dialog, setDialog] = useState<"preload" | "copy" | "template" | "assignment" | null>(null);

  const { data, loading, error, reload } = useAsync(async () => {
    const [detail, assignments, sources] = await Promise.all([
      api<{ gradebook: Gradebook; categories: Category[]; weightWarning: string | null }>(
        `/gradebooks/${gradebookId}`,
      ),
      api<{ assignments: Assignment[] }>(`/gradebooks/${gradebookId}/assignments`),
      api<{ gradebooks: Gradebook[] }>("/gradebooks?templates=include"),
    ]);
    return {
      gradebook: detail.gradebook,
      categories: detail.categories,
      weightWarning: detail.weightWarning,
      assignments: assignments.assignments,
      sources: sources.gradebooks.filter((g) => g.id !== gradebookId),
    };
  }, [gradebookId]);

  if (loading) return <Spinner />;
  if (error) return <div className="notice error">{error}</div>;
  if (!data) return null;

  const totalWeight = data.categories.reduce((sum, c) => sum + c.weight, 0);

  async function addCategory(name: string, weight: number) {
    await api(`/gradebooks/${gradebookId}/categories`, {
      method: "POST",
      body: { name, weight },
    });
    reload();
  }

  async function updateCategory(id: string, patch: Partial<Category>) {
    try {
      await api(`/categories/${id}`, { method: "PATCH", body: patch });
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function followPlan(on: boolean) {
    try {
      await api(`/gradebooks/${gradebookId}`, { method: "PATCH", body: { followsPlan: on } });
      toast.show(on ? "Filled in from the lesson plan." : "No longer follows the lesson plan.");
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function syncNow() {
    try {
      const r = await api<{ created: number; updated: number; removed: number; kept: number }>(
        `/gradebooks/${gradebookId}/sync-plan`,
        { method: "POST" },
      );
      const parts = [
        r.created && `${r.created} added`,
        r.updated && `${r.updated} updated`,
        r.removed && `${r.removed} removed`,
        r.kept && `${r.kept} kept (they hold marks)`,
      ].filter(Boolean);
      toast.show(parts.length ? `From the lesson plan: ${parts.join(", ")}.` : "Already in step with the lesson plan.");
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  async function deleteCategory(id: string) {
    try {
      await api(`/categories/${id}`, { method: "DELETE" });
      toast.show("Category removed. Its assignments are still here, now uncategorised.");
      reload();
    } catch (caught) {
      toast.show(errorMessage(caught), "bad");
    }
  }

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">
            <Link to={`/gradebooks/${gradebookId}`}>{data.gradebook.name}</Link>
          </div>
          <h1>Set up</h1>
        </div>
        <div className="row wrap">
          {data.gradebook.followsPlan && (
            <button className="secondary" onClick={syncNow}>
              Update from lesson plan
            </button>
          )}
          <button className="secondary" onClick={() => setDialog("copy")}>
            Copy from another gradebook
          </button>
          <button className="secondary" onClick={() => setDialog("template")}>
            Save as template
          </button>
          <Link className="btn secondary" to={`/gradebooks/${gradebookId}`}>
            Back to the grid
          </Link>
        </div>
      </div>

      <div className="card">
        <label className="row" style={{ gap: 8, alignItems: "flex-start" }}>
          <input
            type="checkbox"
            style={{ width: "auto", marginTop: 4 }}
            checked={data.gradebook.followsPlan}
            onChange={(e) => followPlan(e.target.checked)}
            disabled={!data.gradebook.sectionId}
          />
          <span>
            <strong>Fill this gradebook from the lesson plan</strong>
            <span className="small muted" style={{ display: "block" }}>
              Homework and tests in the plan become assignments out of 100 on the plan&rsquo;s days, and the
              plan keeps their names and dates up to date{data.gradebook.termName ? ` (only those that fall in ${data.gradebook.termName})` : ""}.
              Points, weights, categories and marks are yours. Anything you add by hand is left alone.
            </span>
          </span>
        </label>
      </div>

      <div className="card">
        <div className="row spread" style={{ marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>Categories and weights</h2>
          <span className={`chip ${Math.abs(totalWeight - 100) < 0.01 ? "" : "missing"}`}>
            {totalWeight}% total
          </span>
        </div>

        {data.weightWarning && (
          <div className="notice warn" style={{ marginBottom: 12 }}>
            {data.weightWarning} A category with nothing marked in it yet is left out and the rest
            are scaled up, so the grade is still fair — but the totals are worth fixing.
          </div>
        )}

        <table className="list">
          <thead>
            <tr>
              <th>Category</th>
              <th className="num">Weight %</th>
              <th className="num">Drop lowest</th>
              {data.gradebook.followsPlan && <th>Fed by the plan</th>}
              <th className="num">Assignments</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.categories.map((category) => (
              <tr key={category.id}>
                <td>
                  <input
                    defaultValue={category.name}
                    onBlur={(e) =>
                      e.target.value !== category.name &&
                      updateCategory(category.id, { name: e.target.value })
                    }
                  />
                </td>
                <td className="num" style={{ width: 110 }}>
                  <input
                    type="number"
                    step="0.5"
                    defaultValue={category.weight}
                    onBlur={(e) =>
                      Number(e.target.value) !== category.weight &&
                      updateCategory(category.id, { weight: Number(e.target.value) })
                    }
                  />
                </td>
                <td className="num" style={{ width: 90 }}>
                  <input
                    type="number"
                    min={0}
                    defaultValue={category.dropLowest}
                    onBlur={(e) =>
                      Number(e.target.value) !== category.dropLowest &&
                      updateCategory(category.id, { dropLowest: Number(e.target.value) })
                    }
                  />
                </td>
                {data.gradebook.followsPlan && (
                  <td style={{ width: 170 }}>
                    <select
                      aria-label={`What the lesson plan puts in ${category.name}`}
                      value={category.planRole ?? ""}
                      onChange={(e) => updateCategory(category.id, { planRole: (e.target.value || null) as PlanRole | null })}
                    >
                      <option value="">Nothing (by hand)</option>
                      <option value="HOMEWORK">Homework</option>
                      <option value="TEST">Tests</option>
                      <option value="FINAL">Semester final</option>
                    </select>
                  </td>
                )}
                <td className="num">{category.assignmentCount ?? 0}</td>
                <td className="num">
                  <button className="ghost small" onClick={() => deleteCategory(category.id)}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <AddCategory onAdd={addCategory} />
      </div>

      <div className="card">
        <div className="row spread wrap" style={{ marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>Assignments · {data.assignments.length}</h2>
          <div className="row">
            <button className="secondary" onClick={() => setDialog("preload")}>
              Preload a list
            </button>
            <button onClick={() => setDialog("assignment")}>Add one</button>
          </div>
        </div>

        {data.assignments.length === 0 ? (
          <div className="small muted">
            Nothing yet. Preload a whole term at once, or copy the assignments in from a template or
            last year&rsquo;s class.
          </div>
        ) : (
          <table className="list">
            <thead>
              <tr>
                <th>Assignment</th>
                <th>Category</th>
                <th className="num">Points</th>
                <th className="num">Weight</th>
                <th>Due</th>
                <th>Status</th>
                <th className="num">Marked</th>
              </tr>
            </thead>
            <tbody>
              {data.assignments.map((assignment) => {
                const category = data.categories.find((c) => c.id === assignment.categoryId);
                return (
                  <tr key={assignment.id}>
                    <td>
                      {assignment.name}
                      {assignment.isExtraCredit && <span className="chip"> extra credit</span>}
                      {assignment.isPending && (
                        <span className="chip pending"> handed in · not marked</span>
                      )}
                      {assignment.copiedFromId && (
                        <span className="small muted"> · copied</span>
                      )}
                      {assignment.fromPlan && (
                        <span className="chip" title="The lesson plan sets this assignment's name and dates">
                          {" "}
                          from the plan
                        </span>
                      )}
                    </td>
                    <td style={{ color: category?.color }}>{category?.name ?? "—"}</td>
                    <td className="num">{assignment.pointsPossible}</td>
                    <td className="num">×{assignment.weight}</td>
                    <td className="muted">
                      {assignment.dueOn ? dayOnly(assignment.dueOn) : "—"}
                    </td>
                    <td>
                      <span className="chip">{assignment.status.toLowerCase()}</span>
                    </td>
                    <td className="num">{assignment.scoreCount ?? 0}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {dialog === "preload" && (
        <PreloadDialog
          gradebookId={gradebookId!}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            reload();
          }}
        />
      )}
      {dialog === "copy" && (
        <CopyDialog
          gradebookId={gradebookId!}
          sources={data.sources}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            reload();
          }}
        />
      )}
      {dialog === "template" && (
        <SaveTemplateDialog
          gradebookId={gradebookId!}
          defaultName={`Template — ${data.gradebook.name}`}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "assignment" && (
        <AssignmentDialog
          gradebookId={gradebookId!}
          categories={data.categories}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function AddCategory({ onAdd }: { onAdd: (name: string, weight: number) => Promise<void> }) {
  const [name, setName] = useState("");
  const [weight, setWeight] = useState("");
  const toast = useToast();

  return (
    <form
      className="row"
      style={{ marginTop: 12 }}
      onSubmit={async (event) => {
        event.preventDefault();
        try {
          await onAdd(name, Number(weight || 0));
          setName("");
          setWeight("");
        } catch (caught) {
          toast.show(errorMessage(caught), "bad");
        }
      }}
    >
      <input
        placeholder="New category — Homework, Tests…"
        value={name}
        onChange={(e) => setName(e.target.value)}
        required
      />
      <input
        type="number"
        step="0.5"
        style={{ width: 110 }}
        placeholder="Weight %"
        value={weight}
        onChange={(e) => setWeight(e.target.value)}
        required
      />
      <button type="submit">Add</button>
    </form>
  );
}

/// Preloading a term: one assignment per line, the way a teacher already has it
/// written down in a plan. Categories are matched by name and created if they are
/// missing, so the paste does not have to be set up first.
function PreloadDialog({
  gradebookId,
  onClose,
  onDone,
}: {
  gradebookId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsed = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name, categoryName, points, dueOn] = line.split("|").map((part) => part?.trim());
      return {
        name,
        categoryName: categoryName || undefined,
        pointsPossible: Number(points ?? 100),
        dueOn: dueOn || undefined,
      };
    })
    .filter((row) => row.name && !Number.isNaN(row.pointsPossible));

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ assignments: unknown[]; categoriesCreated: string[] }>(
        `/gradebooks/${gradebookId}/assignments/bulk`,
        { method: "POST", body: { assignments: parsed } },
      );
      toast.show(
        `Added ${result.assignments.length} assignments` +
          (result.categoriesCreated.length
            ? `, and created ${result.categoriesCreated.join(", ")} at 0% — give them a weight.`
            : "."),
      );
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Preload assignments"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button onClick={submit} disabled={busy || parsed.length === 0}>
            {busy ? "Adding…" : `Add ${parsed.length}`}
          </button>
        </>
      }
    >
      {error && (
        <div className="notice error" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}
      <Field
        label="One per line"
        hint="Name | Category | Points | Due date — everything after the name is optional. A category that does not exist yet is created at 0% weight for you to set."
      >
        <textarea
          rows={10}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={"Declensions I | Homework | 20 | 2026-09-04\nChapter 1 Test | Tests | 100 | 2026-09-18\nRecitation | Participation | 10"}
        />
      </Field>
      {parsed.length > 0 && (
        <div className="small muted">
          {parsed.length} will be added:{" "}
          {parsed
            .slice(0, 4)
            .map((p) => p.name)
            .join(", ")}
          {parsed.length > 4 ? "…" : ""}
        </div>
      )}
    </Dialog>
  );
}

function CopyDialog({
  gradebookId,
  sources,
  onClose,
  onDone,
}: {
  gradebookId: string;
  sources: Gradebook[];
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [sourceGradebookId, setSource] = useState(sources[0]?.id ?? "");
  const [includeAssignments, setIncludeAssignments] = useState(true);
  const [mode, setMode] = useState<"MERGE" | "REPLACE">("MERGE");
  const [shiftDays, setShiftDays] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{
        categoriesCreated: number;
        categoriesMatched: number;
        assignmentsCreated: number;
        assignmentsSkipped: number;
      }>(`/gradebooks/${gradebookId}/copy-from`, {
        method: "POST",
        body: {
          sourceGradebookId,
          includeAssignments,
          mode,
          shiftDueDatesByDays: shiftDays === "" ? undefined : Number(shiftDays),
        },
      });
      toast.show(
        `Copied in ${result.categoriesCreated} new categories and ${result.assignmentsCreated} assignments` +
          (result.assignmentsSkipped ? `, skipping ${result.assignmentsSkipped} already here.` : "."),
      );
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Copy from another gradebook"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button onClick={submit} disabled={busy || !sourceGradebookId}>
            {busy ? "Copying…" : "Copy"}
          </button>
        </>
      }
    >
      {error && (
        <div className="notice error" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}

      <Field label="Copy from">
        <select value={sourceGradebookId} onChange={(e) => setSource(e.target.value)}>
          {sources.map((source) => (
            <option key={source.id} value={source.id}>
              {source.isTemplate ? "Template — " : ""}
              {source.name}
              {source.sectionName ? ` (${source.sectionName})` : ""}
            </option>
          ))}
        </select>
      </Field>

      <label className="row small" style={{ gap: 8, marginBottom: 12 }}>
        <input
          type="checkbox"
          style={{ width: "auto" }}
          checked={includeAssignments}
          onChange={(e) => setIncludeAssignments(e.target.checked)}
        />
        Bring the assignments across, not just the categories and weights
      </label>

      <Field
        label="If something is already here"
        hint="Merge adds what is missing and matches categories by name. Replace clears this gradebook first, and is refused once any mark has been recorded."
      >
        <select value={mode} onChange={(e) => setMode(e.target.value as "MERGE" | "REPLACE")}>
          <option value="MERGE">Merge — keep what is here</option>
          <option value="REPLACE">Replace — clear it first</option>
        </select>
      </Field>

      {includeAssignments && (
        <Field label="Shift due dates by (days)" hint="Leave blank to keep the dates as they are.">
          <input
            type="number"
            value={shiftDays}
            onChange={(e) => setShiftDays(e.target.value)}
            placeholder="e.g. 365"
          />
        </Field>
      )}

      <div className="notice info">Marks are never copied — only the shape of the gradebook.</div>
    </Dialog>
  );
}

function SaveTemplateDialog({
  gradebookId,
  defaultName,
  onClose,
}: {
  gradebookId: string;
  defaultName: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(defaultName);
  const [includeAssignments, setIncludeAssignments] = useState(true);
  const [isShared, setShared] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await api(`/gradebooks/${gradebookId}/save-as-template`, {
        method: "POST",
        body: { name, includeAssignments, isShared },
      });
      toast.show("Saved as a template. It will show up in the preload list.");
      onClose();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Save as template"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button onClick={submit} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      {error && (
        <div className="notice error" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}
      <Field label="Template name">
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <label className="row small" style={{ gap: 8, marginBottom: 10 }}>
        <input
          type="checkbox"
          style={{ width: "auto" }}
          checked={includeAssignments}
          onChange={(e) => setIncludeAssignments(e.target.checked)}
        />
        Include the assignments, not just the categories and weights
      </label>
      <label className="row small" style={{ gap: 8 }}>
        <input
          type="checkbox"
          style={{ width: "auto" }}
          checked={isShared}
          onChange={(e) => setShared(e.target.checked)}
        />
        Share it with every teacher (administrators only)
      </label>
    </Dialog>
  );
}

function AssignmentDialog({
  gradebookId,
  categories,
  onClose,
  onDone,
}: {
  gradebookId: string;
  categories: Category[];
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? "");
  const [pointsPossible, setPoints] = useState("100");
  const [weight, setWeight] = useState("1");
  const [dueOn, setDue] = useState("");
  const [isExtraCredit, setExtra] = useState(false);
  const [isPending, setPending] = useState(false);
  const [status, setStatus] = useState<"PUBLISHED" | "DRAFT">("PUBLISHED");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/gradebooks/${gradebookId}/assignments`, {
        method: "POST",
        body: {
          name,
          categoryId: categoryId || null,
          pointsPossible: Number(pointsPossible),
          weight: Number(weight),
          dueOn: dueOn || undefined,
          isExtraCredit,
          isPending,
          status,
        },
      });
      toast.show("Assignment added.");
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Add an assignment"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="assignment-form" disabled={busy}>
            {busy ? "Adding…" : "Add"}
          </button>
        </>
      }
    >
      <form id="assignment-form" onSubmit={submit}>
        {error && (
          <div className="notice error" style={{ marginBottom: 12 }}>
            {error}
          </div>
        )}
        <Field label="Name">
          <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
        </Field>
        <Field label="Category">
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">Uncategorised</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name} ({category.weight}%)
              </option>
            ))}
          </select>
        </Field>
        <div className="fields">
          <Field label="Points possible">
            <input
              type="number"
              min={0}
              step="0.5"
              value={pointsPossible}
              onChange={(e) => setPoints(e.target.value)}
              required
            />
          </Field>
          <Field label="Weight in category" hint="1 is normal; 2 counts double.">
            <input
              type="number"
              min={0}
              step="0.5"
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
            />
          </Field>
          <Field label="Due">
            <input type="date" value={dueOn} onChange={(e) => setDue(e.target.value)} />
          </Field>
        </div>
        <label className="row small" style={{ gap: 8, marginBottom: 10 }}>
          <input
            type="checkbox"
            style={{ width: "auto" }}
            checked={isExtraCredit}
            onChange={(e) => setExtra(e.target.checked)}
          />
          Extra credit — adds points without adding to the points possible
        </label>
        <label className="row small" style={{ gap: 8, marginBottom: 10 }}>
          <input
            type="checkbox"
            style={{ width: "auto" }}
            checked={isPending}
            onChange={(e) => setPending(e.target.checked)}
          />
          Handed in, not marked yet — it waits in your queue, and families are told the work
          arrived
        </label>
        <Field label="Status">
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as "PUBLISHED" | "DRAFT")}
          >
            <option value="PUBLISHED">Published — counts in the grade</option>
            <option value="DRAFT">Draft — mine only, counts for nothing</option>
          </select>
        </Field>
      </form>
    </Dialog>
  );
}
