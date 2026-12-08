import type { ReactNode } from "react";
import type { ApplicationParent, ChildFields } from "../api/admissions";

/* An application read back, the same way for the family checking it before they submit and for
   the office reading it: the child, where they live, their health and learning, and each parent. */

const day = (value: string | null) => {
  if (!value) return null;
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
};

function address(from: { addressLine1: string | null; addressLine2: string | null; city: string | null; state: string | null; postalCode: string | null }) {
  const cityLine = [from.city, [from.state, from.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const lines = [from.addressLine1, from.addressLine2, cityLine].filter((line) => line && line.trim());
  return lines.length ? lines.join("\n") : null;
}

/// One answer. Text keeps the family's line breaks; nothing given reads as a dash.
function Fact({ label, value }: { label: string; value: ReactNode }) {
  const empty = value === null || value === undefined || (typeof value === "string" && value.trim() === "");
  return (
    <div className="fact">
      <dt>{label}</dt>
      <dd className={typeof value === "string" ? "prewrap" : undefined}>{empty ? <span className="muted">—</span> : value}</dd>
    </div>
  );
}

export function ChildFacts({ app }: { app: ChildFields }) {
  const name = [app.firstName, app.middleName, app.lastName].filter(Boolean).join(" ");
  return (
    <>
      <h3>Student</h3>
      <dl className="facts">
        <Fact label="Legal name" value={name} />
        <Fact label="Goes by" value={app.preferredName} />
        <Fact label="Date of birth" value={day(app.birthDate)} />
        <Fact label="Gender" value={app.gender} />
        <Fact label="Applying for" value={app.gradeApplying ? `Grade ${app.gradeApplying}${app.schoolYear ? `, ${app.schoolYear}` : ""}` : app.schoolYear} />
        <Fact label="Current school" value={app.currentSchool ? `${app.currentSchool}${app.currentGrade ? ` (grade ${app.currentGrade})` : ""}` : null} />
        <Fact label="Languages" value={[app.primaryLanguage, app.otherLanguages].filter(Boolean).join("; ")} />
        <Fact label="Ethnicity / race" value={app.ethnicity} />
        <Fact label="Home address" value={address(app)} />
      </dl>
      <h3>Health and learning</h3>
      <dl className="facts wide">
        <Fact label="Medical needs, allergies, medication" value={app.medicalNotes} />
        <Fact label="Learning support (IEP, 504, therapies, tutoring)" value={app.learningSupport} />
        <Fact label="Anything else" value={app.familyNotes} />
      </dl>
    </>
  );
}

export function ParentFacts({ parent }: { parent: ApplicationParent }) {
  const flags = [
    parent.isPrimaryContact && "Primary contact",
    parent.livesWithStudent ? "Lives with the student" : "Does not live with the student",
    parent.hasCustody ? "Legal custody" : "No legal custody",
  ].filter(Boolean);
  return (
    <div className="parent-card">
      <div className="row spread">
        <strong>
          {`${parent.firstName} ${parent.lastName}`.trim() || "(no name)"}
          {parent.relationship && <span className="muted"> · {parent.relationship}</span>}
        </strong>
      </div>
      <div className="row wrap" style={{ gap: 6, margin: "6px 0 8px" }}>
        {flags.map((flag) => (
          <span key={flag as string} className="chip">
            {flag}
          </span>
        ))}
      </div>
      <dl className="facts">
        <Fact label="Email" value={parent.email ? <a href={`mailto:${parent.email}`}>{parent.email}</a> : null} />
        <Fact label="Phone" value={parent.phone ? <a href={`tel:${parent.phone}`}>{parent.phone}</a> : null} />
        <Fact label="Employer" value={parent.employer} />
        <Fact label="Occupation" value={parent.occupation} />
        <Fact
          label="Address"
          value={parent.sameAddress ? "Same as the student" : address(parent)}
        />
      </dl>
    </div>
  );
}
