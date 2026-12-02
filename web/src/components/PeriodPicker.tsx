import { addDays, weekStart } from "../api/plans";
import { today } from "../api/calendar";
import { resolvePeriod, termsOf, type PeriodChoice, type PeriodScope } from "../api/periods";
import type { Term } from "../api/types";

const SCOPES: { scope: PeriodScope; label: string }[] = [
  { scope: "week", label: "Week" },
  { scope: "quarter", label: "Quarter" },
  { scope: "semester", label: "Semester" },
  { scope: "year", label: "Whole year" },
];

/// Look at a week, a quarter, a semester or the whole year. A class is one thing for the whole
/// year; this only chooses how much of it is on the screen. `onWeek` lets the lesson plan, which
/// already has its own week controls, keep them.
export function PeriodPicker({
  value,
  terms,
  onChange,
  hideWeekControls = false,
}: {
  value: PeriodChoice;
  terms: Term[];
  onChange: (next: PeriodChoice) => void;
  /// The lesson plan has its own week-by-week buttons; leave them to it.
  hideWeekControls?: boolean;
}) {
  const period = resolvePeriod(value, terms);
  const list = value.scope === "quarter" || value.scope === "semester" ? termsOf(terms, value.scope) : [];
  const weekDay = value.day ?? today();

  return (
    <div className="row wrap" style={{ gap: 8, alignItems: "center" }}>
      <div role="group" aria-label="Show" className="row" style={{ gap: 4 }}>
        {SCOPES.map((option) => (
          <button
            key={option.scope}
            type="button"
            className={value.scope === option.scope ? "small" : "secondary small"}
            aria-pressed={value.scope === option.scope}
            onClick={() => onChange({ scope: option.scope, ...(option.scope === "week" ? { day: value.day } : {}) })}
          >
            {option.label}
          </button>
        ))}
      </div>

      {list.length > 0 && (
        <select
          aria-label={value.scope === "quarter" ? "Which quarter" : "Which semester"}
          style={{ width: "auto" }}
          value={period.term?.id ?? ""}
          onChange={(e) => onChange({ scope: value.scope, termId: e.target.value })}
        >
          {list.map((term) => (
            <option key={term.id} value={term.id}>
              {term.name}
            </option>
          ))}
        </select>
      )}

      {value.scope === "week" && !hideWeekControls && (
        <>
          <button type="button" className="secondary small" aria-label="Previous week" onClick={() => onChange({ scope: "week", day: addDays(weekStart(weekDay), -7) })}>
            ‹
          </button>
          <button type="button" className="secondary small" onClick={() => onChange({ scope: "week" })}>
            This week
          </button>
          <button type="button" className="secondary small" aria-label="Next week" onClick={() => onChange({ scope: "week", day: addDays(weekStart(weekDay), 7) })}>
            ›
          </button>
        </>
      )}

      {(value.scope === "quarter" || value.scope === "semester") && list.length === 0 && (
        <span className="small muted">
          No {value.scope === "quarter" ? "quarters" : "semesters"} are set up yet. An administrator adds them under Settings → Terms.
        </span>
      )}
      <span className="small muted">{period.label}</span>
    </div>
  );
}
