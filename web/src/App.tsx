import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Authorize } from "./pages/Authorize";
import { ConnectedApps } from "./pages/ConnectedApps";
import { useAuth } from "./auth/AuthContext";
import { accessFor } from "./auth/roles";
import { Shell } from "./components/Shell";
import { Spinner } from "./components/common";
import { SignIn } from "./pages/SignIn";
import { SetPassword } from "./pages/SetPassword";
import { Home } from "./pages/Home";
import { Classes } from "./pages/Classes";
import { ClassDetail } from "./pages/ClassDetail";
import { ClassPlan } from "./pages/ClassPlan";
import { GradebookGrid } from "./pages/GradebookGrid";
import { GradebookSetup } from "./pages/GradebookSetup";
import { ImportGrades } from "./pages/ImportGrades";
import { FinalGrades } from "./pages/FinalGrades";
import { Homework } from "./pages/Homework";
import { Pending } from "./pages/Pending";
import { Excuses } from "./pages/Excuses";
import { Attendance } from "./pages/Attendance";
import { Calendar } from "./pages/Calendar";
import { Reports } from "./pages/Reports";
import { FamilyReports } from "./pages/FamilyReports";
import { FamilyAttendance } from "./pages/FamilyAttendance";
import { Profile } from "./pages/Profile";
import { StudentProfile } from "./pages/StudentProfile";
import { Settings } from "./pages/Settings";
import { People } from "./pages/People";
import { FamilyHome } from "./pages/FamilyHome";
import { FamilyPlan } from "./pages/FamilyPlan";
import { FamilyTodo } from "./pages/FamilyTodo";
import { FamilyClassDetail } from "./pages/FamilyClassDetail";
import { Apply } from "./pages/Apply";
import { AdmissionDetail, Admissions } from "./pages/Admissions";

export function App() {
  const { user, loading } = useAuth();
  const { pathname } = useLocation();

  // The admissions page is public and stands alone: a family applying has no account, and a
  // signed-in administrator opening it sees exactly what a family sees.
  if (pathname === "/apply") return <Apply />;

  if (loading) return <Spinner />;
  if (!user) {
    // Another app sent them to sign in: keep the address, so once they have, they
    // land back on the request instead of the gradebook's home.
    if (pathname === "/authorize") return <SignIn />;
    return (
      <Routes>
        <Route path="/signin" element={<SignIn />} />
        <Route path="*" element={<Navigate to="/signin" replace />} />
      </Routes>
    );
  }

  // An admin-issued password gets one screen and no further, until it is replaced.
  if (user.mustChangePassword) {
    return (
      <Routes>
        <Route path="*" element={<SetPassword />} />
      </Routes>
    );
  }

  // The sign-in hand-off for the school's other apps stands alone, without the
  // gradebook's navigation around it.
  if (pathname === "/authorize") return <Authorize />;

  /* Each layer is given only the routes it can actually use. The API refuses the
     rest anyway; this is so a parent never lands on a teacher's screen and reads
     an error where a page should be. */
  const { isStaff, isAdmin, isFamily, hasChildren } = accessFor(user);

  return (
    <Shell>
      <Routes>
        <Route path="/" element={isStaff ? <Home /> : <FamilyHome />} />
        {isStaff && <Route path="/classes" element={<Classes />} />}
        {isStaff && <Route path="/classes/:classId" element={<ClassDetail />} />}
        {isStaff && <Route path="/classes/:classId/plan" element={<ClassPlan />} />}
        {isStaff && <Route path="/gradebooks/:gradebookId" element={<GradebookGrid />} />}
        {isStaff && <Route path="/gradebooks/:gradebookId/setup" element={<GradebookSetup />} />}
        {isStaff && <Route path="/gradebooks/:gradebookId/import" element={<ImportGrades />} />}
        {isStaff && (
          <Route path="/gradebooks/:gradebookId/final-grades" element={<FinalGrades />} />
        )}
        {isStaff && <Route path="/pending" element={<Pending />} />}
        {isStaff && <Route path="/excuses" element={<Excuses />} />}
        <Route path="/calendar" element={<Calendar />} />
        <Route path="/attendance" element={isStaff ? <Attendance /> : <FamilyAttendance />} />
        <Route path="/reports" element={isStaff ? <Reports /> : <FamilyReports />} />
        {isStaff && <Route path="/homework" element={<Homework />} />}
        {isAdmin && <Route path="/people" element={<People />} />}
        {isAdmin && <Route path="/apps" element={<ConnectedApps />} />}
        {isAdmin && <Route path="/admissions" element={<Admissions />} />}
        {isAdmin && <Route path="/admissions/:applicationId" element={<AdmissionDetail />} />}
        {/* A teacher with children of their own at the school gets the family
            view too, on its own path so their staff home stays where it was. */}
        {isStaff && hasChildren && <Route path="/children" element={<FamilyHome />} />}
        {hasChildren && <Route path="/family/plan" element={<FamilyPlan />} />}
        {hasChildren && <Route path="/family/todo" element={<FamilyTodo />} />}
        {hasChildren && (
          <Route
            path="/students/:studentId/gradebooks/:gradebookId"
            element={<FamilyClassDetail />}
          />
        )}
        <Route path="/settings" element={<Settings />} />
        <Route path="/profile" element={<Profile />} />
        {isStaff && <Route path="/students/:studentId" element={<StudentProfile />} />}
        <Route path="/signin" element={<Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}
