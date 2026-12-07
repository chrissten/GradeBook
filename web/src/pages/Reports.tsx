import { useState } from "react";
import { Link } from "react-router-dom";
import { api, download } from "../api/client";
import type {
  Gradebook,
  GradebookReport,
  SchoolClass,
  SpecialMarksReport,
  UngradedAssignment,
} from "../api/types";
import { useAccess } from "../auth/roles";
import { Empty, Spinner, errorMessage, percent, useAsync, useToast } from "../components/common";
import { dayOnly } from "../api/calendar";

type Tab = "special" | "ungraded" | "gradebook";

const CODES = ["MWP", "MWA", "MUR", "INC", "REDO"];
const date = (iso: string | null) => (iso ? dayOnly(iso, { month: "short", day: "numeric" }) : "");

/// The reports a teacher or an administrator runs: what is missing and from whom,
/// what has nothing entered yet, and the whole class gradebook. Each is also a
/// spreadsheet, from the same rows.
export function Reports() {
  const access = useAccess();
  const [tab, setTab] = useState<Tab>("special");
  const { data: classes } = useAsync(
    () => api<{ classes: SchoolClass[] }>("/classes").then((r) => r.classes),
    [],
  );

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">Reports</div>
          <h1>Reports</h1>
          <div className="small muted">
            {access.isAdmin ? "Every class in the school." : "The classes you teach."}
          </div>
        </div>
        <div className="row">
          {(
            [
              ["special", "Special marks"],
              ["ungraded", "Not graded yet"],
              ["gradebook", "Class gradebook"],
            ] as [Tab, string][]
          ).map(([id, label]) => (
            <button key={id} className={tab === id ? "" : "secondary"} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === "special" && <SpecialMarks classes={classes ?? []} isAdmin={access.isAdmin} />}
      {tab === "ungraded" && <Ungraded classes={classes ?? []} />}
      {tab === "gradebook" && <ClassGradebook classes={classes ?? []} />}
    </div>
  );
}

function ClassPicker({
  classes,
  value,
  onChange,
  allLabel,
}: {
  classes: SchoolClass[];
  value: string;
  onChange: (id: string) => void;
  allLabel?: string;
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={{ width: 240 }}>
      {allLabel && <option value="">{allLabel}</option>}
      {classes.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

function SpecialMarks({ classes, isAdmin }: { classes: SchoolClass[]; isAdmin: boolean }) {
  const toast = useToast();
  const [codes, setCodes] = useState<string[]>(["MWP", "MWA", "MUR"]);
  const [classId, setClassId] = useState("");
  const [groupBy, setGroupBy] = useState<"class" | "student" | "teacher">("class");

  const query = new URLSearchParams({ groupBy });
  // Nothing ticked means everything: five codes, not "whatever the default is".
  query.set("codes", (codes.length ? codes : CODES).join(","));
  if (classId) query.set("classId", classId);

  const { data, loading, error } = useAsync(
    () => api<SpecialMarksReport>(`/reports/special-marks?${query}`),
    [codes.join(","), classId, groupBy],
  );

  return (
    <div className="card">
      <div className="row" style={{ flexWrap: "wrap", marginBottom: 12 }}>
        {CODES.map((code) => (
          <label key={code} className="row small" style={{ gap: 4 }}>
            <input
              type="checkbox"
              style={{ width: "auto" }}
              checked={codes.includes(code)}
              onChange={(e) =>
                setCodes((c) => (e.target.checked ? [...c, code] : c.filter((x) => x !== code)))
              }
            />
            {code}
          </label>
        ))}
        <ClassPicker classes={classes} value={classId} onChange={setClassId} allLabel="All classes" />
        <select
          value={groupBy}
          onChange={(e) => setGroupBy(e.target.value as typeof groupBy)}
          style={{ width: 170 }}
        >
          <option value="class">Group by class</option>
          <option value="student">Group by student</option>
          <option value="teacher">Group by teacher</option>
        </select>
        <button
          className="secondary"
          onClick={() =>
            download(`/reports/special-marks.xlsx?${query}`, "special-marks.xlsx").catch((e) =>
              toast.show(errorMessage(e), "bad"),
            )
          }
        >
          Download spreadsheet
        </button>
      </div>
      {isAdmin && (
        <div className="small muted" style={{ marginBottom: 8 }}>
          As an administrator you see every teacher&rsquo;s classes.
        </div>
      )}

      {loading ? (
        <Spinner />
      ) : error ? (
        <div className="notice error">{error}</div>
      ) : !data || data.total === 0 ? (
        <Empty title="Nothing outstanding">No marks carry the selected codes.</Empty>
      ) : (
        data.groups.map((group) => (
          <div key={group.key} style={{ marginBottom: 16 }}>
            <h3>
              {group.label} <span className="muted small">({group.rows.length})</span>
            </h3>
            <table className="list">
              <thead>
                <tr>
                  {groupBy !== "student" && <th>Student</th>}
                  {groupBy !== "class" && <th>Class</th>}
                  <th>Assignment</th>
                  <th>Due</th>
                  <th>Code</th>
                  <th className="num">Days</th>
                  <th>Remark</th>
                </tr>
              </thead>
              <tbody>
                {group.rows.map((r) => (
                  <tr key={r.scoreId}>
                    {groupBy !== "student" && <td>{r.studentName}</td>}
                    {groupBy !== "class" && <td>{r.className}</td>}
                    <td>
                      <Link to={`/gradebooks/${r.gradebookId}`}>{r.assignmentName}</Link>
                    </td>
                    <td>{date(r.dueOn)}</td>
                    <td title={r.codeLabel}>
                      <b>{r.code}</b>
                    </td>
                    <td className="num">{r.daysOutstanding}</td>
                    <td>{r.comment ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))
      )}
    </div>
  );
}

function Ungraded({ classes }: { classes: SchoolClass[] }) {
  const toast = useToast();
  const [classId, setClassId] = useState("");
  const [includeNotDue, setIncludeNotDue] = useState(false);
  const query = new URLSearchParams({ includeNotDue: String(includeNotDue) });
  if (classId) query.set("classId", classId);

  const { data, loading, error } = useAsync(
    () => api<{ assignments: UngradedAssignment[] }>(`/reports/ungraded?${query}`),
    [classId, includeNotDue],
  );

  return (
    <div className="card">
      <div className="row" style={{ flexWrap: "wrap", marginBottom: 12 }}>
        <ClassPicker classes={classes} value={classId} onChange={setClassId} allLabel="All classes" />
        <label className="row small" style={{ gap: 4 }}>
          <input
            type="checkbox"
            style={{ width: "auto" }}
            checked={includeNotDue}
            onChange={(e) => setIncludeNotDue(e.target.checked)}
          />
          Include work not yet due
        </label>
        <button
          className="secondary"
          onClick={() =>
            download(`/reports/ungraded.xlsx?${query}`, "not-graded.xlsx").catch((e) =>
              toast.show(errorMessage(e), "bad"),
            )
          }
        >
          Download spreadsheet
        </button>
      </div>

      {loading ? (
        <Spinner />
      ) : error ? (
        <div className="notice error">{error}</div>
      ) : !data || data.assignments.length === 0 ? (
        <Empty title="Everything due has a grade entered" />
      ) : (
        <table className="list">
          <thead>
            <tr>
              <th>Class</th>
              <th>Assignment</th>
              <th>Due</th>
              <th className="num">No entry</th>
              <th>Students</th>
            </tr>
          </thead>
          <tbody>
            {data.assignments.map((a) => (
              <tr key={a.assignmentId}>
                <td>{a.className}</td>
                <td>
                  <Link to={`/gradebooks/${a.gradebookId}`}>{a.assignmentName}</Link>
                  {a.handedIn && <span className="chip pending">handed in</span>}
                </td>
                <td>{date(a.dueOn)}</td>
                <td className="num">
                  {a.withoutEntry} of {a.roster}
                </td>
                <td className="small">{a.students.join("; ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function ClassGradebook({ classes }: { classes: SchoolClass[] }) {
  const toast = useToast();
  const { data: gradebooks } = useAsync(
    () => api<{ gradebooks: Gradebook[] }>("/gradebooks").then((r) => r.gradebooks),
    [],
  );
  const choices = (gradebooks ?? []).filter((g) => g.sectionId);
  const [picked, setPicked] = useState("");
  const gradebookId = picked || choices[0]?.id || "";
  const name = (g: Gradebook) => classes.find((c) => c.id === g.sectionId)?.name ?? g.name;

  const { data, loading, error } = useAsync(
    () =>
      gradebookId
        ? api<GradebookReport>(`/reports/gradebooks/${gradebookId}/report`)
        : Promise.resolve(null),
    [gradebookId],
  );

  return (
    <div className="card">
      <div className="row" style={{ flexWrap: "wrap", marginBottom: 12 }}>
        <select value={gradebookId} onChange={(e) => setPicked(e.target.value)} style={{ width: 280 }}>
          {choices.map((g) => (
            <option key={g.id} value={g.id}>
              {name(g)} — {g.name}
            </option>
          ))}
        </select>
        <button
          className="secondary"
          disabled={!gradebookId}
          onClick={() =>
            download(`/reports/gradebooks/${gradebookId}/report.xlsx`, "gradebook-report.xlsx").catch(
              (e) => toast.show(errorMessage(e), "bad"),
            )
          }
        >
          Download spreadsheet
        </button>
      </div>

      {!gradebookId ? (
        <Empty title="No class gradebooks yet" />
      ) : loading ? (
        <Spinner />
      ) : error ? (
        <div className="notice error">{error}</div>
      ) : data ? (
        <div style={{ overflowX: "auto" }}>
          <table className="list">
            <thead>
              <tr>
                <th>Student</th>
                {data.assignments.map((a) => (
                  <th key={a.id} title={a.category ?? undefined}>
                    {a.name}
                    <div className="small muted">
                      {date(a.dueOn)} · /{a.isExtraCredit ? "extra" : a.pointsPossible}
                    </div>
                  </th>
                ))}
                <th className="num">Average</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.studentId}>
                  <td>{row.studentName}</td>
                  {data.assignments.map((a) => {
                    const m = row.marks[a.id];
                    return (
                      <td key={a.id} title={m.comment ?? m.codeLabel ?? undefined}>
                        {m.points ?? ""}
                        {m.isLate && <span className="muted"> late</span>}
                        {m.code && <b> {m.code}</b>}
                        {!m.code && m.state === "handed-in" && <span className="muted">in</span>}
                        {m.comment && <span className="muted"> ✎</span>}
                      </td>
                    );
                  })}
                  <td className="num">
                    {percent(row.percent)} {row.letter ?? ""}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>
                  <b>Class average</b>
                </td>
                {data.assignments.map((a) => (
                  <td key={a.id}>{a.average === null ? "—" : a.average.toFixed(1)}</td>
                ))}
                <td className="num">
                  <b>{percent(data.classAverage)}</b>
                </td>
              </tr>
            </tfoot>
          </table>
          <div className="small muted" style={{ marginTop: 6 }}>
            ✎ marks carry a teacher&rsquo;s remark; hover to read it. Assignment averages count
            numbers and zero-codes, as the grid does.
          </div>
        </div>
      ) : null}
    </div>
  );
}
