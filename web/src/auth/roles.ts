import type { Role, User } from "../api/types";
import { useAuth } from "./AuthContext";

/* Four layers of account, and the app has to agree with the API about what each
   one is:

     ADMIN    the whole school — every class, every account, the setup itself
     TEACHER  the classes they are assigned to, and nothing of anyone else's
     PARENT   their own children, once a teacher has published
     STUDENT  their own classes, on the same terms

   The API decides this for real; what is here only keeps the screens honest, so
   nobody is shown a door that will not open. Everything is derived from the one
   role on the account, so there is a single place to read when the answer to
   "who sees this?" is in doubt. */

export interface Access {
  role: Role | null;
  /// Sees everything in the school, and is the only one who changes its setup.
  isAdmin: boolean;
  /// Marks work: their own classes only.
  isTeacher: boolean;
  /// Admin or teacher — the staff side of the app.
  isStaff: boolean;
  isParent: boolean;
  isStudent: boolean;
  /// Parent or student: read-only, published-only, and narrowed to named students.
  isFamily: boolean;
  /// A guardian of children at the school — which a teacher or an administrator
  /// can be as well. Role is the job; this is whose parent they are.
  isGuardian: boolean;
  /// Has a family view to look at, whichever way they came by it.
  hasChildren: boolean;
  /// What the first tab is called, in the SchoolCues idiom the school knows.
  viewName: string;
  /// Whose grades this account is looking at, in the second person.
  subject: string;
}

export function accessFor(user: Pick<User, "role" | "childCount"> | null): Access {
  const role = user?.role ?? null;
  const isAdmin = role === "ADMIN";
  const isTeacher = role === "TEACHER";
  const isParent = role === "PARENT";
  const isStudent = role === "STUDENT";
  const isGuardian = (user?.childCount ?? 0) > 0;

  return {
    role,
    isAdmin,
    isTeacher,
    isStaff: isAdmin || isTeacher,
    isParent,
    isStudent,
    isFamily: isParent || isStudent,
    isGuardian,
    hasChildren: isParent || isStudent || isGuardian,
    viewName: isStudent ? "Student View" : isParent ? "Parents View" : "Teachers/Staff View",
    subject: isStudent ? "your classes" : "your child",
  };
}

export const useAccess = () => accessFor(useAuth().user);
