import { NavLink, Link, useNavigate } from "react-router-dom";
import type { ReactNode } from "react";
import { useAuth } from "../auth/AuthContext";
import { useAccess } from "../auth/roles";
import { Version } from "./Version";

/// The SchoolCues shell — school mark on the left, who you are on the right, a
/// band of tabs under it — wearing Duc in Altum's own colours and faces.
///
/// The band is where the four layers become visible: a teacher gets their
/// classes, an admin gets the school as well, a parent gets their children and a
/// student gets themselves.
export function Shell({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const access = useAccess();

  const staffTabs = [
    { to: "/", label: "Teachers/Staff View", sub: "Your classes and marks", end: true },
    // Plenty of the staff room are parents here as well. The two views sit side
    // by side, the way SchoolCues puts them, so switching is one click and never
    // a second account.
    ...(access.isGuardian
      ? [{ to: "/children", label: "Parents View", sub: "Your own children" }]
      : []),
    { to: "/classes", label: "Classes", sub: "Rosters and gradebooks" },
    { to: "/calendar", label: "Calendar", sub: "Campus and home days" },
    { to: "/attendance", label: "Attendance", sub: "Take the roll" },
    { to: "/reports", label: "Reports", sub: "Grades, missing work" },
    { to: "/pending", label: "Pending", sub: "Waiting on you" },
    {
      to: "/excuses",
      label: "Excuses",
      sub: access.isAdmin ? "Requests to approve" : "Your requests",
    },
    { to: "/homework", label: "Homework", sub: "Handed in by students" },
    ...(access.isAdmin
      ? [
          { to: "/people", label: "People", sub: "Accounts and who sees what" },
          { to: "/admissions", label: "Admissions", sub: "Applications from new families" },
          { to: "/apps", label: "Apps", sub: "One login for school apps" },
          { to: "/settings", label: "School Setup", sub: "Codes and notifications" },
        ]
      : [{ to: "/settings", label: "Settings", sub: "Notifications" }]),
  ];

  const familyTabs = [
    {
      to: "/",
      label: access.viewName,
      sub: access.isStudent ? "Your classes and grades" : "For your child",
      end: true,
    },
    { to: "/family/todo", label: "To do", sub: access.isStudent ? "Your work, by day" : "Each child's work, by day" },
    { to: "/family/plan", label: "Lesson plans", sub: "What each class is doing" },
    { to: "/reports", label: "Reports", sub: "Grades and missing work" },
    { to: "/calendar", label: "Calendar", sub: "Campus and home days" },
    { to: "/attendance", label: "Attendance", sub: "Days in and out" },
    { to: "/settings", label: "Settings", sub: "Your account" },
  ];

  const tabs = access.isStaff ? staffTabs : familyTabs;

  return (
    <div className="app">
      <header className="masthead">
        <div className="masthead-inner">
          <Link className="brand" to="/">
            <img src="/logo.png" alt="" />
            <div>
              <div className="brand-name">{user?.schoolName ?? "Duc in Altum"}</div>
              <div className="brand-sub">Gradebook</div>
            </div>
          </Link>
          <div className="masthead-right">
            <span>
              Welcome <strong>{user ? `${user.lastName}, ${user.firstName}` : ""}</strong>
            </span>
            <Link className="small" to="/profile">
              Manage Profile
            </Link>
            <button
              className="ghost small"
              onClick={async () => {
                await signOut();
                navigate("/signin");
              }}
            >
              Logout
            </button>
          </div>
        </div>
      </header>

      <nav className="navband">
        <div className="navband-inner">
          {tabs.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              className={({ isActive }) => `navtab ${isActive ? "active" : ""}`}
            >
              {tab.label}
              <small>{tab.sub}</small>
            </NavLink>
          ))}
        </div>
      </nav>

      <main>{children}</main>

      <footer className="sitefoot">
        <div className="sitefoot-inner">
          <span>{user?.schoolName ?? "Duc in Altum Classical Academy"}</span>
          <span>Duc in altum — put out into the deep.</span>
          <Version />
        </div>
      </footer>
    </div>
  );
}
