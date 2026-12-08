import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  DOCUMENT_LABELS,
  applyApi,
  blankParent,
  humanSize,
  type AdmissionsForm,
  type ApplicationParent,
  type ChildFields,
  type FamilyApplication,
} from "../api/admissions";
import { ChildFacts, ParentFacts } from "../components/ApplicationFacts";
import { Field, Spinner, errorMessage } from "../components/common";

/* The admissions page: public, no account. A family starts with a name and an email, and from
   then on the application is theirs through a private link (the part after the #), which is also
   emailed to them. It saves as they type. They can add parents, upload supporting documents, check
   it all over and submit; after that they can still send documents while the office decides. */

type Step = "student" | "parents" | "documents" | "review";

const STEPS: { key: Step; label: string }[] = [
  { key: "student", label: "1. Student" },
  { key: "parents", label: "2. Parents & guardians" },
  { key: "documents", label: "3. Documents" },
  { key: "review", label: "4. Review & submit" },
];

const RELATIONSHIPS = ["Mother", "Father", "Stepmother", "Stepfather", "Guardian", "Grandmother", "Grandfather", "Other"];

type Draft = ChildFields & { parents: ApplicationParent[] };

const tokenFromHash = () => {
  const value = window.location.hash.replace(/^#/, "");
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
};

function draftFrom(app: FamilyApplication): Draft {
  const { status: _s, contactEmail: _c, canEdit: _e, canUpload: _u, submittedAt: _t, familyMessage: _f, missing: _m, documents: _d, ...rest } = app;
  return { ...rest, parents: app.parents.length ? app.parents : [blankParent(true)] };
}

export function Apply() {
  const [form, setForm] = useState<AdmissionsForm | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(tokenFromHash);

  useEffect(() => {
    applyApi<AdmissionsForm>("/apply/form")
      .then(setForm)
      .catch((caught) => setFormError(errorMessage(caught)));
    const onHash = () => setToken(tokenFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    document.title = form ? `Apply to ${form.schoolName}` : "Admissions";
  }, [form]);

  return (
    <div className="apply">
      <header className="apply-head">
        <img src="/logo.png" alt="" />
        <div>
          <div className="brand-name">{form?.schoolName ?? "Duc in Altum Classical Academy"}</div>
          <div className="brand-sub">Admissions</div>
        </div>
      </header>
      <main className="apply-main">
        {formError && <div className="notice error">{formError}</div>}
        {!form && !formError && <Spinner />}
        {form && (token ? <Application form={form} token={token} /> : <Start form={form} />)}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Starting, or finding the link again
// ---------------------------------------------------------------------------

function Start({ form }: { form: AdmissionsForm }) {
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [email, setEmail] = useState("");
  const [relationship, setRelationship] = useState("");
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [resendEmail, setResendEmail] = useState("");
  const [resent, setResent] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);

  async function start(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { token } = await applyApi<{ token: string }>("/apply/start", {
        body: { firstName: first, lastName: last, email, relationship: relationship || undefined, website },
        formToken: form.formToken,
      });
      window.location.hash = token;
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function resend(event: FormEvent) {
    event.preventDefault();
    setResendError(null);
    try {
      await applyApi("/apply/resend", { body: { email: resendEmail, website }, formToken: form.formToken });
      setResent(true);
    } catch (caught) {
      setResendError(errorMessage(caught));
    }
  }

  return (
    <div className="stack">
      <div className="card">
        <h1>Apply to {form.schoolName}</h1>
        <p>
          Tell us about your child and your family, and upload anything that helps us know them: report cards, a learning
          plan (IEP or 504), evaluations. It takes about 15 minutes, and it saves as you go, so you can stop and come back.
        </p>
        <p className="muted small">Applying for more than one child? Start one application for each.</p>
      </div>

      <form className="card" onSubmit={start}>
        <h2>Start an application</h2>
        <p className="muted small">We'll email you a private link so you can come back to it.</p>
        {error && <div className="notice error" style={{ marginBottom: 14 }}>{error}</div>}
        <div className="fields">
          <Field label="Your first name">
            <input value={first} onChange={(e) => setFirst(e.target.value)} autoComplete="given-name" required />
          </Field>
          <Field label="Your last name">
            <input value={last} onChange={(e) => setLast(e.target.value)} autoComplete="family-name" required />
          </Field>
        </div>
        <div className="fields">
          <Field label="Your email address">
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
          </Field>
          <Field label="You are the student's">
            <RelationshipInput value={relationship} onChange={setRelationship} />
          </Field>
        </div>
        {/* Hidden from people; a bot fills it in and is quietly ignored. */}
        <input
          className="honeypot"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          name="website"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
        <button type="submit" disabled={busy}>
          {busy ? "Starting…" : "Start the application"}
        </button>
      </form>

      <form className="card" onSubmit={resend}>
        <h2>Already started?</h2>
        {resent ? (
          <div className="notice info">
            If there is an application for that address, we've emailed a new link to it. Earlier links no longer work.
          </div>
        ) : (
          <>
            <p className="muted small">Enter the email you started with and we'll send you a new link.</p>
            {resendError && <div className="notice error" style={{ marginBottom: 14 }}>{resendError}</div>}
            <div className="row" style={{ alignItems: "flex-end" }}>
              <div style={{ flex: 1 }}>
                <Field label="Email address">
                  <input type="email" value={resendEmail} onChange={(e) => setResendEmail(e.target.value)} required />
                </Field>
              </div>
              <button type="submit" className="secondary" style={{ marginBottom: 14 }}>
                Email my link
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}

function RelationshipInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <>
      <input list="relationships" value={value} onChange={(e) => onChange(e.target.value)} placeholder="Mother, father, guardian…" />
      <datalist id="relationships">
        {RELATIONSHIPS.map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>
    </>
  );
}

// ---------------------------------------------------------------------------
// The application
// ---------------------------------------------------------------------------

type SaveState = "saved" | "unsaved" | "saving" | "error";

function Application({ form, token }: { form: AdmissionsForm; token: string }) {
  const [app, setApp] = useState<FamilyApplication | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [step, setStep] = useState<Step>("student");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // The latest draft and whether it has been sent, read by the timer and by flush().
  const latest = useRef<Draft | null>(null);
  const dirty = useRef(false);
  const timer = useRef<number | null>(null);
  const inFlight = useRef<Promise<void> | null>(null);

  useEffect(() => {
    setApp(null);
    setLoadError(null);
    applyApi<FamilyApplication>("/apply/application", { token })
      .then((loaded) => {
        setApp(loaded);
        const d = draftFrom(loaded);
        setDraft(d);
        latest.current = d;
        if (loaded.status !== "DRAFT") setStep("review");
      })
      .catch((caught) => setLoadError(errorMessage(caught)));
  }, [token]);

  const save = useCallback(async () => {
    if (timer.current) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    if (inFlight.current) await inFlight.current;
    if (!dirty.current || !latest.current) return;
    dirty.current = false;
    setSaveState("saving");
    const sending = latest.current;
    inFlight.current = (async () => {
      try {
        const saved = await applyApi<FamilyApplication>("/apply/application", { method: "PUT", body: sending, token });
        setApp(saved);
        setSaveError(null);
        setSaveState(dirty.current ? "unsaved" : "saved");
      } catch (caught) {
        dirty.current = true;
        setSaveError(errorMessage(caught));
        setSaveState("error");
      } finally {
        inFlight.current = null;
      }
    })();
    await inFlight.current;
  }, [token]);

  // Leaving with something unsaved: say so, the way any editor does.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  function change(next: Draft) {
    setDraft(next);
    latest.current = next;
    dirty.current = true;
    setSaveState("unsaved");
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), 1200);
  }

  async function goTo(next: Step) {
    await save();
    setStep(next);
    window.scrollTo({ top: 0 });
  }

  async function submit() {
    setSubmitting(true);
    setSubmitError(null);
    try {
      await save();
      const saved = await applyApi<FamilyApplication>("/apply/application/submit", { method: "POST", token });
      setApp(saved);
      window.scrollTo({ top: 0 });
    } catch (caught) {
      setSubmitError(errorMessage(caught));
    } finally {
      setSubmitting(false);
    }
  }

  if (loadError) {
    return (
      <div className="card">
        <h1>We couldn't open this application</h1>
        <div className="notice error" style={{ marginBottom: 14 }}>{loadError}</div>
        <a className="btn secondary" href="/apply">Back to the admissions page</a>
      </div>
    );
  }
  if (!app || !draft) return <Spinner />;

  const childName = `${draft.preferredName || draft.firstName} ${draft.lastName}`.trim();

  if (app.status === "WITHDRAWN") {
    return (
      <div className="card">
        <h1>{childName || "This application"} was withdrawn</h1>
        <p>Contact the admissions office if you would like to apply again.</p>
      </div>
    );
  }

  if (app.status === "SUBMITTED") {
    return (
      <div className="stack">
        <div className="card">
          <h1>Thank you</h1>
          <p>
            We received {childName ? `${childName}'s` : "your"} application on{" "}
            {new Date(app.submittedAt!).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}. The
            admissions office will be in touch at {app.contactEmail}.
          </p>
          <p className="muted small">
            To change something you've already sent, contact the office. You can still upload more documents below.
          </p>
        </div>
        <Documents form={form} token={token} app={app} onChange={setApp} />
        <div className="card">
          <h2>What you sent</h2>
          <ChildFacts app={app} />
          <h3>Parents and guardians</h3>
          <div className="parent-cards">
            {app.parents.map((p) => (
              <ParentFacts key={p.id} parent={p} />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="card apply-intro">
        <div className="row spread wrap">
          <div>
            <div className="crumb">Application</div>
            <h1 style={{ margin: 0 }}>{childName || "Your child"}</h1>
          </div>
          <SaveBadge state={saveState} onRetry={() => void save()} />
        </div>
        {app.familyMessage && (
          <div className="notice warn" style={{ marginTop: 12 }}>
            <strong>The admissions office sent this back to you:</strong> {app.familyMessage}
          </div>
        )}
        {saveError && <div className="notice error" style={{ marginTop: 12 }}>Not saved: {saveError}</div>}
        <p className="muted small" style={{ marginBottom: 0 }}>
          This page's address is your private link. Bookmark it, or use the one we emailed to {app.contactEmail}. Anyone with the
          link can open the application, so don't share it.
        </p>
      </div>

      <nav className="steps" aria-label="Application steps">
        {STEPS.map((s) => (
          <button key={s.key} className={`step ${step === s.key ? "active" : ""}`} onClick={() => void goTo(s.key)}>
            {s.label}
          </button>
        ))}
      </nav>

      {step === "student" && <StudentStep form={form} draft={draft} change={change} />}
      {step === "parents" && <ParentsStep draft={draft} change={change} />}
      {step === "documents" && <Documents form={form} token={token} app={app} onChange={setApp} />}
      {step === "review" && (
        <div className="card">
          <h2>Check it over</h2>
          {app.missing.length > 0 ? (
            <div className="notice warn" style={{ marginBottom: 16 }}>
              <strong>Before you can submit, fill in:</strong>
              <ul style={{ margin: "6px 0 0" }}>
                {app.missing.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="notice info" style={{ marginBottom: 16 }}>
              Everything we need is here. Look it over, then submit.
            </div>
          )}
          <ChildFacts app={app} />
          <h3>Parents and guardians</h3>
          <div className="parent-cards">
            {app.parents.map((p) => (
              <ParentFacts key={p.id} parent={p} />
            ))}
          </div>
          <h3>Documents</h3>
          {app.documents.length === 0 ? (
            <p className="muted">None uploaded. You can still send them after you submit.</p>
          ) : (
            <ul>
              {app.documents.map((d) => (
                <li key={d.id}>
                  {DOCUMENT_LABELS[d.kind] ?? d.kind}: {d.fileName}
                </li>
              ))}
            </ul>
          )}
          {submitError && <div className="notice error" style={{ margin: "14px 0" }}>{submitError}</div>}
          <div className="row" style={{ marginTop: 18 }}>
            <button onClick={() => void submit()} disabled={submitting || app.missing.length > 0 || saveState === "saving"}>
              {submitting ? "Submitting…" : "Submit the application"}
            </button>
            <span className="muted small">Once submitted, the office will review it. You can still send documents.</span>
          </div>
        </div>
      )}

      {step !== "review" && (
        <div className="row spread">
          <button
            className="secondary"
            disabled={step === "student"}
            onClick={() => void goTo(STEPS[STEPS.findIndex((s) => s.key === step) - 1].key)}
          >
            Back
          </button>
          <button onClick={() => void goTo(STEPS[STEPS.findIndex((s) => s.key === step) + 1].key)}>Save and continue</button>
        </div>
      )}
    </div>
  );
}

function SaveBadge({ state, onRetry }: { state: SaveState; onRetry: () => void }) {
  if (state === "error") {
    return (
      <button className="secondary small" onClick={onRetry}>
        Not saved — try again
      </button>
    );
  }
  const words = { saved: "All changes saved", unsaved: "Unsaved changes…", saving: "Saving…" }[state];
  return <span className={`save-state ${state}`}>{words}</span>;
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

/// A text box bound to one optional field of the draft.
function bindText<T extends object>(value: T, onChange: (next: T) => void) {
  return (key: keyof T, props: Record<string, unknown> = {}) => (
    <input
      value={(value[key] as string | null) ?? ""}
      onChange={(e) => onChange({ ...value, [key]: e.target.value })}
      {...props}
    />
  );
}

function StudentStep({ form, draft, change }: { form: AdmissionsForm; draft: Draft; change: (d: Draft) => void }) {
  const input = bindText(draft, change);
  const area = (key: keyof ChildFields, rows = 3) => (
    <textarea rows={rows} value={(draft[key] as string | null) ?? ""} onChange={(e) => change({ ...draft, [key]: e.target.value })} />
  );
  const select = (key: keyof ChildFields, options: string[], render: (o: string) => string = (o) => o) => (
    <select value={(draft[key] as string | null) ?? ""} onChange={(e) => change({ ...draft, [key]: e.target.value || null })}>
      <option value="">Choose…</option>
      {options.map((o) => (
        <option key={o} value={o}>
          {render(o)}
        </option>
      ))}
    </select>
  );

  return (
    <div className="card">
      <h2>About the student</h2>
      <div className="fields">
        <Field label="Legal first name *">{input("firstName", { autoComplete: "off" })}</Field>
        <Field label="Middle name">{input("middleName", { autoComplete: "off" })}</Field>
        <Field label="Legal last name *">{input("lastName", { autoComplete: "off" })}</Field>
        <Field label="Goes by" hint="If not their first name">{input("preferredName", { autoComplete: "off" })}</Field>
      </div>
      <div className="fields">
        <Field label="Date of birth *">{input("birthDate", { type: "date" })}</Field>
        <Field label="Gender">{select("gender", ["Female", "Male"])}</Field>
        <Field label="Grade applying for *">{select("gradeApplying", form.grades, (g) => (/^\d+$/.test(g) ? `Grade ${g}` : g))}</Field>
        <Field label="School year *">{select("schoolYear", form.schoolYears)}</Field>
      </div>
      <div className="fields">
        <Field label="Current or most recent school" hint="Or “Homeschool”">{input("currentSchool")}</Field>
        <Field label="Current grade">{input("currentGrade")}</Field>
        <Field label="Primary language at home">{input("primaryLanguage")}</Field>
        <Field label="Other languages spoken">{input("otherLanguages")}</Field>
      </div>
      <Field label="Ethnicity / race" hint="Optional. Used only for the school's own reporting.">
        {input("ethnicity")}
      </Field>

      <h3>Home address *</h3>
      <AddressFields value={draft} onChange={(next) => change({ ...draft, ...next })} />

      <h3>Health and learning</h3>
      <Field label="Medical needs, allergies or medication we should know about">{area("medicalNotes")}</Field>
      <Field
        label="Learning support"
        hint="Does the student have an IEP, a 504 plan, or another learning plan? Any therapies, tutoring or diagnoses? You can upload the plans in step 3."
      >
        {area("learningSupport", 4)}
      </Field>
      <Field label="Anything else you'd like us to know?">{area("familyNotes", 4)}</Field>
    </div>
  );
}

type AddressShape = Pick<ChildFields, "addressLine1" | "addressLine2" | "city" | "state" | "postalCode">;

function AddressFields<T extends AddressShape>({ value, onChange }: { value: T; onChange: (next: T) => void }) {
  const input = bindText(value, onChange);
  return (
    <>
      <Field label="Street address">{input("addressLine1", { autoComplete: "address-line1" })}</Field>
      <Field label="Apartment, suite, etc.">{input("addressLine2", { autoComplete: "address-line2" })}</Field>
      <div className="fields">
        <Field label="City">{input("city", { autoComplete: "address-level2" })}</Field>
        <Field label="State">{input("state", { autoComplete: "address-level1" })}</Field>
        <Field label="ZIP code">{input("postalCode", { autoComplete: "postal-code", inputMode: "numeric" })}</Field>
      </div>
    </>
  );
}

function ParentsStep({ draft, change }: { draft: Draft; change: (d: Draft) => void }) {
  const setParent = (index: number, next: ApplicationParent) =>
    change({ ...draft, parents: draft.parents.map((p, i) => (i === index ? next : p)) });
  const makePrimary = (index: number) =>
    change({ ...draft, parents: draft.parents.map((p, i) => ({ ...p, isPrimaryContact: i === index })) });
  const remove = (index: number) => {
    const rest = draft.parents.filter((_, i) => i !== index);
    if (rest.length && !rest.some((p) => p.isPrimaryContact)) rest[0] = { ...rest[0], isPrimaryContact: true };
    change({ ...draft, parents: rest });
  };

  return (
    <div className="stack">
      <div className="card">
        <h2>Parents and guardians</h2>
        <p className="muted small" style={{ margin: 0 }}>
          List everyone who cares for the student: both parents, a step-parent, a guardian, a grandparent who does the school run.
          Each needs an email address or a phone number.
        </p>
      </div>
      {draft.parents.map((parent, index) => (
        <ParentEditor
          key={index}
          index={index}
          parent={parent}
          onChange={(next) => setParent(index, next)}
          onPrimary={() => makePrimary(index)}
          onRemove={draft.parents.length > 1 ? () => remove(index) : undefined}
        />
      ))}
      {draft.parents.length < 6 && (
        <div>
          <button className="secondary" onClick={() => change({ ...draft, parents: [...draft.parents, blankParent(false)] })}>
            + Add another parent or guardian
          </button>
        </div>
      )}
    </div>
  );
}

function ParentEditor({
  index,
  parent,
  onChange,
  onPrimary,
  onRemove,
}: {
  index: number;
  parent: ApplicationParent;
  onChange: (next: ApplicationParent) => void;
  onPrimary: () => void;
  onRemove?: () => void;
}) {
  const input = bindText(parent, onChange);
  const check = (key: "sameAddress" | "livesWithStudent" | "hasCustody", label: ReactNode) => (
    <label className="check">
      <input type="checkbox" checked={parent[key]} onChange={(e) => onChange({ ...parent, [key]: e.target.checked })} />
      {label}
    </label>
  );
  return (
    <div className="card">
      <div className="row spread" style={{ marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>{`${parent.firstName} ${parent.lastName}`.trim() || `Parent or guardian ${index + 1}`}</h3>
        {onRemove && (
          <button className="ghost small" onClick={onRemove}>
            Remove
          </button>
        )}
      </div>
      <div className="fields">
        <Field label="First name *">{input("firstName")}</Field>
        <Field label="Last name *">{input("lastName")}</Field>
        <Field label="Relationship to the student *">
          <RelationshipInput value={parent.relationship ?? ""} onChange={(relationship) => onChange({ ...parent, relationship })} />
        </Field>
      </div>
      <div className="fields">
        <Field label="Email">{input("email", { type: "email", autoComplete: "off" })}</Field>
        <Field label="Phone">{input("phone", { type: "tel", autoComplete: "off" })}</Field>
        <Field label="Employer">{input("employer")}</Field>
        <Field label="Occupation">{input("occupation")}</Field>
      </div>
      <div className="checks">
        <label className="check">
          <input type="radio" name="primary-contact" checked={parent.isPrimaryContact} onChange={onPrimary} />
          Primary contact: the school calls and writes to them first
        </label>
        {check("livesWithStudent", "Lives with the student")}
        {check("hasCustody", "Has legal custody, or is the student's legal guardian")}
        {check("sameAddress", "Lives at the student's address")}
      </div>
      {!parent.sameAddress && (
        <div style={{ marginTop: 12 }}>
          <AddressFields value={parent} onChange={onChange} />
        </div>
      )}
    </div>
  );
}

function Documents({
  form,
  token,
  app,
  onChange,
}: {
  form: AdmissionsForm;
  token: string;
  app: FamilyApplication;
  onChange: (app: FamilyApplication) => void;
}) {
  const [kind, setKind] = useState("");
  const [description, setDescription] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!kind) return setError("Say what kind of document this is");
    if (files.length === 0) return setError("Choose a file to upload");
    const tooBig = files.find((f) => f.size > form.limits.fileBytes);
    if (tooBig) return setError(`"${tooBig.name}" is larger than ${humanSize(form.limits.fileBytes)}`);
    setBusy(true);
    setError(null);
    const body = new FormData();
    body.append("kind", kind);
    if (description.trim()) body.append("description", description.trim());
    for (const file of files) body.append("files", file, file.name);
    try {
      onChange(await applyApi<FamilyApplication>("/apply/application/documents", { formData: body, token }));
      setKind("");
      setDescription("");
      setFiles([]);
      if (fileInput.current) fileInput.current.value = "";
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    try {
      onChange(await applyApi<FamilyApplication>(`/apply/application/documents/${id}`, { method: "DELETE", token }));
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  return (
    <div className="card">
      <h2>Supporting documents</h2>
      <p className="muted small">
        Recent report cards, any learning plan (IEP, 504), psychological or educational evaluations, test scores, letters of
        recommendation. PDFs, photos and Word documents up to {humanSize(form.limits.fileBytes)} each. Only the admissions
        office can open them.
      </p>

      {app.documents.length > 0 && (
        <table className="list" style={{ marginBottom: 18 }}>
          <tbody>
            {app.documents.map((d) => (
              <tr key={d.id}>
                <td>
                  <div>
                    <strong>{DOCUMENT_LABELS[d.kind] ?? d.kind}</strong>
                  </div>
                  {d.description && <div className="small">{d.description}</div>}
                  <div className="small muted wrap-anywhere">
                    {d.fileName} · {humanSize(d.sizeBytes)}
                  </div>
                </td>
                <td style={{ textAlign: "right", width: 90 }}>
                  {app.canEdit && (
                    <button className="ghost small" onClick={() => void remove(d.id)}>
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {!form.uploadsEnabled ? (
        <div className="notice warn">Uploads are not available right now. Email your documents to the admissions office.</div>
      ) : app.canUpload ? (
        <form onSubmit={upload} className="upload-box">
          {error && <div className="notice error" style={{ marginBottom: 12 }}>{error}</div>}
          <div className="fields">
            <Field label="What is it?">
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="">Choose…</option>
                {form.documentKinds.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Description" hint="Optional: “Grade 4 report card, spring 2026”">
              <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} />
            </Field>
          </div>
          <Field label={`File${form.limits.filesPerUpload > 1 ? "s" : ""}`}>
            <input
              ref={fileInput}
              type="file"
              multiple
              accept={form.limits.extensions.join(",")}
              onChange={(e) => setFiles([...(e.target.files ?? [])])}
            />
          </Field>
          <button type="submit" disabled={busy}>
            {busy ? "Uploading…" : "Upload"}
          </button>
        </form>
      ) : null}
    </div>
  );
}
