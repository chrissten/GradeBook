import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import type { Assignment, Category } from "../api/types";
import { Dialog, Field, errorMessage, useToast } from "./common";

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : "");

/// Add an assignment, or change one. The same dialog opens from the gradebook's set-up list, from
/// a column of the grid, and from a piece of work in the lesson plan, so there is one way to say
/// what an assignment is however a teacher got to it.
///
/// An assignment the lesson plan made takes its name and dates from the plan, so those are shown
/// and not editable here, with the way to the plan beside them; points, weight, category and
/// status stay the teacher's.
export function AssignmentEditor({
  gradebookId,
  classId,
  categories,
  assignment,
  onClose,
  onSaved,
}: {
  gradebookId: string;
  /// The class, so an assignment from the plan can link back to it.
  classId: string | null;
  categories: Category[];
  /// Null to add a new one.
  assignment: Assignment | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const editing = assignment !== null;
  const fromPlan = assignment?.fromPlan ?? false;

  const [name, setName] = useState(assignment?.name ?? "");
  const [categoryId, setCategoryId] = useState(assignment ? (assignment.categoryId ?? "") : (categories[0]?.id ?? ""));
  const [pointsPossible, setPoints] = useState(String(assignment?.pointsPossible ?? 100));
  const [weight, setWeight] = useState(String(assignment?.weight ?? 1));
  const [assignedOn, setAssigned] = useState(day(assignment?.assignedOn));
  const [dueOn, setDue] = useState(day(assignment?.dueOn));
  const [description, setDescription] = useState(assignment?.description ?? "");
  const [isExtraCredit, setExtra] = useState(assignment?.isExtraCredit ?? false);
  const [isPending, setPending] = useState(assignment?.isPending ?? false);
  const [status, setStatus] = useState<Assignment["status"]>(assignment?.status ?? "PUBLISHED");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const planLink = !classId
    ? null
    : assignment?.planWorkId
      ? `/classes/${classId}/plan?work=${assignment.planWorkId}`
      : assignment?.dueOn
        ? `/classes/${classId}/plan?date=${day(assignment.dueOn)}`
        : `/classes/${classId}/plan`;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const common = {
        categoryId: categoryId || null,
        description,
        pointsPossible: Number(pointsPossible),
        weight: Number(weight),
        isExtraCredit,
        isPending,
        status,
      };
      if (assignment) {
        await api(`/assignments/${assignment.id}`, {
          method: "PATCH",
          body: fromPlan ? common : { ...common, name, assignedOn: assignedOn || null, dueOn: dueOn || null },
        });
        toast.show("Saved.");
      } else {
        await api(`/gradebooks/${gradebookId}/assignments`, {
          method: "POST",
          body: { ...common, name, assignedOn: assignedOn || undefined, dueOn: dueOn || undefined },
        });
        toast.show("Assignment added.");
      }
      onSaved();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  async function remove() {
    if (!assignment) return;
    if (!window.confirm(`Delete “${assignment.name}”? This cannot be undone.`)) return;
    setBusy(true);
    try {
      await api(`/assignments/${assignment.id}`, { method: "DELETE" });
      toast.show("Assignment deleted.");
      onSaved();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={editing ? "Edit assignment" : "Add an assignment"}
      onClose={onClose}
      footer={
        <>
          {editing && !fromPlan && (
            <button className="ghost" type="button" style={{ marginRight: "auto" }} onClick={remove} disabled={busy}>
              Delete
            </button>
          )}
          <button className="secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="assignment-form" disabled={busy}>
            {busy ? "Saving…" : editing ? "Save" : "Add"}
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
        {fromPlan && (
          <div className="notice" style={{ marginBottom: 12 }}>
            The lesson plan made this assignment, so its name and dates come from the plan.{" "}
            {planLink && <Link to={planLink}>Change them in the lesson plan →</Link>}
          </div>
        )}
        {editing && (assignment.scoreCount ?? 0) > 0 && (
          <div className="small muted" style={{ marginBottom: 10 }}>
            {assignment.scoreCount} marks are recorded on this assignment.
          </div>
        )}

        <Field label="Name">
          <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus={!fromPlan} disabled={fromPlan} />
        </Field>
        {assignment?.code && (
          <Field
            label="Assignment ID"
            hint="Names this assignment in the lesson plan, the homework dropbox and your folders of scans. It does not change when the assignment is renamed."
          >
            <input value={assignment.code} readOnly style={{ fontFamily: "ui-monospace, monospace" }} onFocus={(e) => e.target.select()} />
          </Field>
        )}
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
              autoFocus={fromPlan}
            />
          </Field>
          <Field label="Weight in category" hint="1 is normal; 2 counts double.">
            <input type="number" min={0} step="0.5" value={weight} onChange={(e) => setWeight(e.target.value)} />
          </Field>
        </div>
        <div className="fields">
          <Field label="Assigned">
            <input type="date" value={assignedOn} onChange={(e) => setAssigned(e.target.value)} disabled={fromPlan} />
          </Field>
          <Field label="Due">
            <input type="date" value={dueOn} onChange={(e) => setDue(e.target.value)} disabled={fromPlan} />
          </Field>
        </div>
        <Field label="Description" hint="Optional. Families see it with the assignment.">
          <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <label className="row small" style={{ gap: 8, marginBottom: 10 }}>
          <input type="checkbox" style={{ width: "auto" }} checked={isExtraCredit} onChange={(e) => setExtra(e.target.checked)} />
          Extra credit — adds points without adding to the points possible
        </label>
        <label className="row small" style={{ gap: 8, marginBottom: 10 }}>
          <input type="checkbox" style={{ width: "auto" }} checked={isPending} onChange={(e) => setPending(e.target.checked)} />
          Handed in, not marked yet — it waits in your queue, and families are told the work arrived
        </label>
        <Field
          label="Status"
          hint={
            status === "DRAFT"
              ? "A draft is visible to you only and stays out of the grade."
              : status === "ARCHIVED"
                ? "Archived keeps it on record but out of every calculation."
                : "Published counts in the grade and, once the gradebook is published, shows to families."
          }
        >
          <select value={status} onChange={(e) => setStatus(e.target.value as Assignment["status"])}>
            <option value="PUBLISHED">Published</option>
            <option value="DRAFT">Draft</option>
            {editing && <option value="ARCHIVED">Archived</option>}
          </select>
        </Field>
        {editing && fromPlan && (
          <div className="small muted">
            To remove it, take the work out of the lesson plan, or archive it here. It cannot be deleted in
            the gradebook, because the plan would make it again.
          </div>
        )}
      </form>
    </Dialog>
  );
}
