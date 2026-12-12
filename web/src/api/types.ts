export type Role = "ADMIN" | "TEACHER" | "PARENT" | "STUDENT";
export type CodeTreatment = "ZERO" | "EXCLUDED" | "PENDING";
export type AssignmentStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";

export interface User {
  id: string;
  /// The login ID: what they sign in with, and it does not change when an email does.
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  /// "Mr", "Mrs", "Dr"…: how this person is named on classes ("Mr Stehno"). Null means the full name.
  honorific?: string | null;
  name: string;
  role: Role;
  schoolId: string;
  studentId: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  schoolName?: string;
  /// Children this account is a guardian of. A teacher can be a parent too.
  childCount?: number;
}

export interface Session {
  accessToken: string;
  refreshToken: string;
  user: User;
}

export interface Student {
  id: string;
  studentNumber: string | null;
  firstName: string;
  lastName: string;
  preferredName: string | null;
  displayName: string;
  gradeLevel: string | null;
  isActive: boolean;
}

export interface SchoolClass {
  id: string;
  name: string;
  subject: string | null;
  /// The class part of its assignment IDs ("Alg2" in 2627_Alg2_5.1_Exercises); null until one is made.
  idCode: string | null;
  period: string | null;
  room: string | null;
  gradeLevel: string | null;
  isActive: boolean;
  acceptsHomework: boolean;
  weeklyProgressReport: boolean;
  studentCount: number | null;
  teacherIds: string[] | null;
}

export interface Term {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
}

export interface GradeCode {
  id: string;
  code: string;
  label: string;
  treatment: CodeTreatment;
  color: string;
  penaltyPercent: number | null;
  /// Only an administrator can apply it; a teacher choosing it files a request.
  requiresApproval: boolean;
  isSystem: boolean;
  isActive: boolean;
  position: number;
}

export type PlanRole = "HOMEWORK" | "TEST" | "FINAL";

export interface Category {
  id: string;
  gradebookId: string;
  name: string;
  weight: number;
  dropLowest: number;
  color: string;
  /// Which lesson-plan lines feed this category; null for one filled by hand.
  planRole: PlanRole | null;
  position: number;
  assignmentCount: number | null;
}

export interface Assignment {
  id: string;
  gradebookId: string;
  categoryId: string | null;
  name: string;
  description: string | null;
  pointsPossible: number;
  weight: number;
  assignedOn: string | null;
  dueOn: string | null;
  status: AssignmentStatus;
  isExtraCredit: boolean;
  /// Handed in and waiting to be marked.
  isPending: boolean;
  pendingSince: string | null;
  position: number;
  copiedFromId: string | null;
  /// Made by the lesson plan, which owns its name and dates.
  fromPlan: boolean;
  /// The piece of plan work behind it, when it came from homework in the plan.
  planWorkId: string | null;
  /// Its ID, such as 2627_Alg2_5.1_Exercises. Teachers only: null on anything a family reads.
  code: string | null;
  scoreCount: number | null;
  /// Dropbox homework for this assignment not yet ticked off as completed.
  homeworkCount: number | null;
}

export interface Gradebook {
  id: string;
  schoolId: string;
  sectionId: string | null;
  sectionName: string | null;
  termId: string | null;
  termName: string | null;
  name: string;
  gradingMode: "WEIGHTED_CATEGORIES" | "TOTAL_POINTS";
  scaleId: string | null;
  isTemplate: boolean;
  isShared: boolean;
  /// Who made it. A template is its author's until an admin shares it.
  ownerId: string | null;
  publishGrades: boolean;
  /// Filled from the class's lesson plan: homework and tests become assignments.
  followsPlan: boolean;
  copiedFromId: string | null;
  assignmentCount: number | null;
  categoryCount: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface Score {
  id: string;
  assignmentId: string;
  studentId: string;
  points: number | null;
  codeId: string | null;
  code: string | null;
  comment: string | null;
  /// Handed in late: `points` is what the work earned, before the school's late penalty.
  isLate: boolean;
  isPending: boolean;
  pendingSince: string | null;
  updatedAt: string;
}

export interface CategoryResult {
  categoryId: string;
  name: string;
  weight: number;
  percent: number | null;
  earned: number;
  possible: number;
  counted: number;
  droppedAssignmentIds: string[];
}

export interface Grade {
  /// Above 100 when extra credit has been earned.
  percent: number | null;
  letter: string | null;
  categories: CategoryResult[];
  pending: number;
  missing: number;
  ungraded: number;
}

export interface GridRow {
  student: Student;
  scores: Score[];
  grade: Grade;
}

export interface PendingExcuse {
  id: string;
  assignmentId: string;
  studentId: string;
  code: string;
  reason: string | null;
}

export interface ExcuseRequest {
  id: string;
  status: "PENDING" | "APPROVED" | "DENIED" | "CANCELLED";
  gradebookId: string;
  gradebookName: string;
  className: string | null;
  assignmentId: string;
  assignmentName: string;
  studentId: string;
  studentName: string;
  code: string;
  reason: string | null;
  requestedById: string;
  requestedByName: string;
  requestedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

/// What one student has handed in for one assignment, through the dropbox or filed by a teacher.
export interface HandIn {
  assignmentId: string;
  studentId: string;
  count: number;
  lastHandedInAt: string;
  /// The latest hand-in not ticked Completed on the Homework screen.
  lastOpenHandedInAt: string | null;
  /// Newest first.
  submissionIds: string[];
  fileCount: number;
}

export interface Grid {
  categories: Category[];
  assignments: Assignment[];
  excuseRequests: PendingExcuse[];
  /// Empty for a family.
  handIns: HandIn[];
  rows: GridRow[];
}

export interface PendingItem {
  scoreId: string;
  gradebookId: string;
  gradebookName: string;
  className: string | null;
  assignmentId: string;
  assignmentName: string;
  dueOn: string | null;
  studentId: string;
  studentName: string;
  code: string | null;
  pendingSince: string | null;
  daysPending: number;
}

/// A whole assignment sitting in the queue: the work is in, none of it — or not
/// all of it — has been marked.
export interface PendingAssignment {
  assignmentId: string;
  gradebookId: string;
  gradebookName: string;
  className: string | null;
  assignmentName: string;
  dueOn: string | null;
  pendingSince: string | null;
  daysPending: number;
  marked: number;
  roster: number;
}

export interface Notification {
  id: string;
  type:
    | "PENDING_SCORES"
    | "UNGRADED_ASSIGNMENT"
    | "MISSING_WORK"
    | "GRADE_POSTED"
    | "EXCUSE_REQUESTED"
    | "EXCUSE_DECIDED"
    | "MARK_ALERT"
    | "SPECIAL_MARKS_DIGEST"
    | "WEEKLY_PROGRESS"
    | "PLAN_CHANGED"
    | "ADMISSION_SUBMITTED";
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationPreferences {
  pendingDigest: "OFF" | "DAILY" | "WEEKLY";
  emailEnabled: boolean;
  digestHour: number;
  pendingAfterDays: number;
  markAlerts: boolean;
  weeklyReport: boolean;
  followUpDigest: boolean;
  planAlerts: boolean;
}

export interface ImportMark {
  assignmentId: string | null;
  assignmentName: string;
  previous: string | null;
  value: string;
  status: "OK" | "WARNING" | "ERROR";
  message: string | null;
}

export interface ImportPreviewRow {
  rowNumber: number;
  studentId: string | null;
  studentLabel: string;
  status: "OK" | "WARNING" | "ERROR";
  message: string | null;
  marks: ImportMark[];
}

export interface ImportPreview {
  batch: {
    id: string;
    gradebookId: string;
    fileName: string;
    status: "PREVIEW" | "COMMITTED" | "CANCELLED" | "FAILED";
    rowCount: number;
    errorCount: number;
    createdAt: string;
    committedAt: string | null;
  };
  rows: ImportPreviewRow[];
  unmatchedColumns: string[];
  summary: { rows: number; marks: number; errors: number; warnings: number };
}

export interface FamilyClass {
  gradebookId: string;
  gradebookName: string;
  className: string | null;
  termName: string | null;
  teacherNames: string[];
  grade: Grade;
}

export interface FamilyStudent {
  student: Student;
  classes: FamilyClass[];
}

export interface FinalGrade {
  student: Student;
  /// What the marks add up to, untouched by any override.
  calculated: Grade;
  overridePercent: number | null;
  overrideLetter: string | null;
  overrideReason: string | null;
  remark: string | null;
  isReleased: boolean;
  effectivePercent: number | null;
  effectiveLetter: string | null;
  updatedAt: string | null;
}

export type AttendanceStatus =
  | "PRESENT"
  | "TARDY"
  | "ABSENT"
  | "MIDDAY_ARRIVAL"
  | "MIDDAY_DEPARTURE";

export interface AttendanceRecord {
  date: string;
  status: AttendanceStatus;
  /// P, T, A, MDA or MDD.
  code: string;
  note: string | null;
}

export interface AttendanceDay {
  date: string;
  /// Why attendance is not taken that day (a closure or teacher training day by name, a
  /// homeschool day, or a weekend). Attendance is taken on campus days only.
  noAttendance: string | null;
  students: { student: Student; record: AttendanceRecord | null }[];
}

export interface AttendanceHistory {
  student: Student;
  from: string;
  to: string;
  records: AttendanceRecord[];
  summary: { recorded: number; counts: Record<AttendanceStatus, number> };
}

export interface SpecialMarkRow {
  scoreId: string;
  studentId: string;
  studentName: string;
  classId: string | null;
  className: string;
  gradebookId: string;
  gradebookName: string;
  teacherIds: string[];
  teacherNames: string[];
  assignmentId: string;
  assignmentName: string;
  dueOn: string | null;
  code: string;
  codeLabel: string;
  comment: string | null;
  markedOn: string;
  daysOutstanding: number;
}

export interface SpecialMarksReport {
  codes: string[] | null;
  total: number;
  groups: { key: string; label: string; rows: SpecialMarkRow[] }[];
}

export interface UngradedAssignment {
  gradebookId: string;
  gradebookName: string;
  classId: string | null;
  className: string;
  assignmentId: string;
  assignmentName: string;
  dueOn: string | null;
  handedIn: boolean;
  roster: number;
  withoutEntry: number;
  students: string[];
}

export interface ReportMark {
  points: number | null;
  /// Handed in late: `points` is before the school's late penalty.
  isLate: boolean;
  percent: number | null;
  code: string | null;
  codeLabel: string | null;
  comment: string | null;
  state: "graded" | "coded" | "handed-in" | "not-graded";
}

export interface GradebookReport {
  gradebookId: string;
  gradebookName: string;
  classId: string | null;
  className: string;
  termName: string | null;
  teacherNames: string[];
  gradingMode: string;
  categories: { name: string; weight: number }[];
  assignments: {
    id: string;
    name: string;
    category: string | null;
    dueOn: string | null;
    pointsPossible: number;
    isExtraCredit: boolean;
    average: number | null;
  }[];
  rows: {
    studentId: string;
    studentName: string;
    marks: Record<string, ReportMark>;
    percent: number | null;
    letter: string | null;
    missing: number;
    pending: number;
  }[];
  classAverage: number | null;
}

export interface StudentGradebookReport {
  student: { id: string; displayName: string };
  classes: (GradebookReport & { notGraded: string[] })[];
}

export type CalendarEntryKind = "CLOSED" | "SPECIAL_EVENT";
export type CalendarDayType = "CAMPUS" | "HOMESCHOOL" | "CLOSED" | "SPECIAL_EVENT" | "NO_SCHOOL";

export interface CalendarEntry {
  id: string;
  kind: CalendarEntryKind;
  name: string;
  note: string | null;
  /// Calendar days, YYYY-MM-DD, inclusive.
  startDate: string;
  endDate: string;
}

export interface CalendarYear {
  id: string;
  name: string;
  firstDay: string;
  lastDay: string;
  /// 1 = Monday ... 5 = Friday.
  campusWeekdays: number[];
  entries: CalendarEntry[];
  summary: {
    campusDays: number;
    homeschoolDays: number;
    closedDays: number;
    specialEvents: number;
    weeks: number;
  };
}

export interface CalendarDay {
  date: string;
  /// 0 = Sunday ... 6 = Saturday.
  weekday: number;
  type: CalendarDayType;
  name: string | null;
  /// The instructional week, counted across the year; null on a weekend or a week
  /// with no lessons.
  week: number | null;
}

export type PlanItemKind =
  | "TOPIC"
  | "ACTIVITY"
  | "TEST"
  | "READ"
  | "REVIEW"
  | "WRITE"
  | "PREPARE"
  | "WORK"
  | "CHECK"
  | "DUE"
  | "NOTE";

export interface PlanItem {
  id: string;
  kind: PlanItemKind;
  text: string;
  /// WORK: which problems or part; CHECK and DUE: an override of what the work adds up to.
  scope: string | null;
  notes: string[];
  /// `code` is the assignment ID, which only the class's teachers and administrators are sent.
  work: { id: string; title: string; code: string | null } | null;
  /// The problems as shown, and how many when they are numbers.
  shown: string | null;
  count: number | null;
  /// A number written twice or out of order in a list that still counts.
  warnings: string[];
}

export interface PlanDay {
  date: string;
  weekday: number;
  type: CalendarDayType;
  name: string | null;
  week: number | null;
  /// Why the class does not meet on a lesson day, when it does not.
  noClass: string | null;
  /// Whether families can see this day's week. A draft week is read by the class's teachers and
  /// administrators only.
  published: boolean;
  items: PlanItem[];
}

/// One line that mentions a piece of work: where it is assigned, checked or due.
export interface PlanWorkLine {
  id: string;
  date: string;
  kind: PlanItemKind;
  /// What was typed: the problems for an assignment, an override for a check or due date.
  scope: string | null;
  shown: string | null;
  count: number | null;
  warnings: string[];
}

/// One class's plan for a child, as that child's family may read it.
export interface FamilyPlanClass {
  classId: string;
  className: string;
  teacherNames: string[];
  /// True when the reader also teaches the class (or is an administrator), so drafts are included.
  canSeeDrafts: boolean;
  days: PlanDay[];
}

export interface FamilyPlanResponse {
  student: Student;
  classes: FamilyPlanClass[];
}

/// One thing a child has to do, from a lesson plan: homework on the day it is checked or handed in
/// (with the day it was set), a test, reading, writing, preparing or reviewing on its own day.
export interface TodoItem {
  date: string;
  classId: string;
  className: string;
  kind: PlanItemKind;
  title: string;
  detail: string | null;
  count: number | null;
  assignedOn: string | null;
  /// From a week families cannot see yet: shown only to someone who also teaches the class.
  draft: boolean;
  /// Where the child stands on it, from their mark and hand-ins. Null when the list cannot know
  /// (reading, a line the gradebook does not follow) or there is nothing to say yet.
  status: TodoStatus | null;
}

export type TodoState = "GRADED" | "MISSING" | "HANDED_IN" | "NOT_IN";

export interface TodoStatus {
  state: TodoState;
  /// "9/10", "9/10 late", "Excused": GRADED and MISSING only.
  mark: string | null;
  gradebookId: string | null;
  handedInAt: string | null;
}

export interface FamilyTodoResponse {
  children: { student: Student; items: TodoItem[] }[];
  /// The school's date, which decides what is past.
  today: string;
}

/// A class whose plan has weeks families cannot see yet.
export interface PlanAwaiting {
  classId: string;
  className: string;
  teachers: string[];
  draftWeeks: number;
  /// The Sundays of the first and last draft week.
  firstWeek: string;
  lastWeek: string;
  publishedWeeks: number;
}

/// What loading a plan file did, or would do.
export interface PlanImportResult {
  written: boolean;
  dayCount: number;
  lines: number;
  firstDate: string | null;
  lastDate: string | null;
  skipped: string[];
  warnings: string[];
  mismatches: string[];
  observations: string[];
  /// How many of the days are in weeks families can already read.
  publishedDays: number;
  plannedDays: number | null;
  works: number | null;
}

/// A gradebook assignment a gradebook that follows the plan made from a piece of work.
export interface PlanWorkAssignment {
  id: string;
  name: string;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  gradebookId: string;
  gradebookName: string;
  termName: string | null;
}

export interface PlanWorkSummary {
  id: string;
  title: string;
  /// The assignment ID, such as 2627_Alg2_5.1_Exercises.
  code: string | null;
  count: number | null;
  shown: string | null;
  assignedOn: string | null;
  dueOn: string | null;
  uses: number;
}
