import { Link, NavLink } from "react-router-dom";
import type { ReactNode } from "react";
import type { Gradebook } from "../api/types";

/// The head of every gradebook screen, laid out the way SchoolCues' Grade Entry
/// screen is: a back arrow, the class in bold with one quiet line of facts under it,
/// and a row of tabs for the gradebook's own screens. Duc in Altum's colours and faces.
export function GradebookHeader({
  gradebook,
  subtitle,
  actions,
}: {
  gradebook: Pick<
    Gradebook,
    "id" | "name" | "sectionId" | "sectionName" | "termName" | "gradingMode"
  >;
  /// Replaces the default line of facts (class · term · how it grades).
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  const base = `/gradebooks/${gradebook.id}`;
  const facts = [
    gradebook.sectionName,
    gradebook.termName ?? "Whole year",
    gradebook.gradingMode === "WEIGHTED_CATEGORIES"
      ? "Weighted categories"
      : "Total points",
  ]
    .filter(Boolean)
    .join(" · ");

  const tabs = [
    { to: `${base}/setup`, label: "Assignments" },
    { to: base, label: "Grade Entry", end: true },
    { to: `${base}/final-grades`, label: "Final Grades" },
    { to: `${base}/import`, label: "Bulk Upload" },
  ];

  return (
    <div className="gb-top">
      <div className="gb-head">
        <Link
          className="gb-back"
          to={
            gradebook.sectionId ? `/classes/${gradebook.sectionId}` : "/classes"
          }
          aria-label={
            gradebook.sectionId ? "Back to the class" : "Back to classes"
          }
          title={gradebook.sectionId ? "Back to the class" : "Back to classes"}
        >
          ←
        </Link>
        <div className="gb-title">
          <h1>{gradebook.name}</h1>
          <div className="gb-sub">{subtitle ?? facts}</div>
        </div>
        {actions && <div className="gb-actions">{actions}</div>}
      </div>
      <nav className="gb-tabs" aria-label="Gradebook">
        {tabs.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.end}
            className={({ isActive }) => `gb-tab ${isActive ? "active" : ""}`}
          >
            {tab.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
