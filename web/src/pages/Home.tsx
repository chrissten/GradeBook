import { Link } from "react-router-dom";
import { api } from "../api/client";
import type { ApplicationSummary } from "../api/admissions";
import type { Gradebook, Notification, PendingItem } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Spinner, useAsync } from "../components/common";

interface Tile {
  to: string;
  title: string;
  body: string;
  /// The module's icon, as SchoolCues draws it: the block colour and its drop
  /// shadow are part of the artwork, so the tile puts nothing behind it.
  icon: string;
  badge?: number;
}

/// The launcher, in the shape staff already know from SchoolCues: a two-column
/// list of modules, each with its icon, its name, and a line saying what it is
/// for. The counts on the tiles are the whole point of the screen — what is
/// waiting for you, before you have clicked anything.
export function Home() {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";

  const { data, loading } = useAsync(
    async () => {
      const [gradebooks, pending, notifications, admissions] = await Promise.all([
        api<{ gradebooks: Gradebook[] }>("/gradebooks"),
        api<{ items: PendingItem[]; total: number }>("/pending"),
        api<{ notifications: Notification[]; unread: number }>("/notifications?unreadOnly=true"),
        // A count on a tile is not worth losing the home page over.
        isAdmin
          ? api<{ applications: ApplicationSummary[] }>("/admissions").catch(() => ({ applications: [] }))
          : Promise.resolve({ applications: [] as ApplicationSummary[] }),
      ]);
      // Applications submitted that nobody has decided on yet.
      const toReview = admissions.applications.filter((a) => a.status === "SUBMITTED" || a.status === "REVIEWING").length;
      return { gradebooks: gradebooks.gradebooks, pending, notifications, toReview };
    },
    [],
  );

  if (loading) return <Spinner />;

  const tiles: Tile[] = [
    {
      to: "/classes",
      title: "Grade Book",
      body: "Your classes, their assignments and every mark — the grid you enter grades in.",
      icon: "/icons/gradebook.jpg",
    },
    {
      to: "/pending",
      title: "Pending",
      body: "Marks you left pending, oldest first, so nothing quietly sits unfinished.",
      icon: "/icons/pending.jpg",
      badge: data?.pending.total,
    },
    {
      to: "/homework",
      title: "Homework",
      body: "Photos and files students handed in through the homework dropbox, for your classes.",
      icon: "/icons/roster.png",
    },
    {
      to: "/classes",
      title: "Bulk Upload",
      body: "Import a spreadsheet of marks. Every row is checked and shown back before anything is written.",
      icon: "/icons/upload.png",
    },
    {
      to: "/classes",
      title: "Assignment Templates",
      body: "Preload a term of assignments with their weights, or copy them in from another gradebook.",
      icon: "/icons/templates.png",
    },
    {
      to: "/classes",
      title: "Class Rosters",
      body: "Who is in each class, and which teacher it belongs to.",
      icon: "/icons/roster.png",
    },
    {
      to: "/settings",
      title: "Grade Codes",
      body: "Absent, missing, pending, excused — what each mark means and what it does to an average.",
      icon: "/icons/codes.png",
    },
    {
      to: "/settings",
      title: "Notifications",
      body: "How and when you are told about work still waiting on you.",
      icon: "/icons/notifications.png",
      badge: data?.notifications.unread,
    },
    ...(isAdmin
      ? [
          {
            to: "/people",
            title: "People",
            body: "Accounts and what each one sees: administrators, teachers, parents and students.",
            icon: "/icons/people.png",
          },
          {
            to: "/people",
            title: "Reports",
            body: "A student's whole transcript, or the roster with its guardians — and a grade sheet on every class.",
            icon: "/icons/reports.png",
          },
          {
            to: "/admissions",
            title: "Admissions",
            body: "Applications from new families: the student, their parents and the documents they sent.",
            icon: "/icons/people.png",
            badge: data?.toReview,
          },
          {
            to: "/apps",
            title: "Connected Apps",
            body: "Let the school's other apps, like the photo album, sign people in with their gradebook account.",
            icon: "/icons/setup.png",
          },
          {
            to: "/settings",
            title: "School Setup",
            body: "Terms, grade codes and the grading scale.",
            icon: "/icons/setup.png",
          },
        ]
      : []),
  ];

  const recent = (data?.gradebooks ?? []).slice(0, 4);

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <div className="crumb">Teachers / Staff</div>
          <h1>What would you like to work on?</h1>
        </div>
        {data && data.pending.total > 0 && (
          <div className="notice warn">
            {data.pending.total} pending {data.pending.total === 1 ? "mark is" : "marks are"} waiting
            on you. <Link to="/pending">Open the queue →</Link>
          </div>
        )}
      </div>

      <div className="tiles">
        {tiles.map((tile, index) => (
          <Link className="tile" to={tile.to} key={`${tile.title}-${index}`}>
            <div className="tile-icon">
              <img src={tile.icon} alt="" width={101} height={78} />
            </div>
            <div>
              <div className="tile-title">
                {tile.title}
                {tile.badge ? <span className="tile-badge">{tile.badge}</span> : null}
              </div>
              <div className="tile-body">{tile.body}</div>
            </div>
          </Link>
        ))}
      </div>

      {recent.length > 0 && (
        <div className="card">
          <h2>Pick up where you left off</h2>
          <table className="list">
            <thead>
              <tr>
                <th>Gradebook</th>
                <th>Class</th>
                <th>Term</th>
                <th className="num">Assignments</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {recent.map((gradebook) => (
                <tr key={gradebook.id}>
                  <td>
                    <Link to={`/gradebooks/${gradebook.id}`}>{gradebook.name}</Link>
                  </td>
                  <td className="muted">{gradebook.sectionName ?? "—"}</td>
                  <td className="muted">{gradebook.termName ?? "—"}</td>
                  <td className="num">{gradebook.assignmentCount ?? 0}</td>
                  <td className="num">
                    {gradebook.publishGrades ? (
                      <span className="chip">Published</span>
                    ) : (
                      <span className="chip">Not published</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
