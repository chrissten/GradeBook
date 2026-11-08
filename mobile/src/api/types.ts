export interface User {
  id: string;
  email: string;
  username: string;
  firstName: string;
  lastName: string;
  role: 'ADMIN' | 'TEACHER' | 'PARENT' | 'STUDENT';
  mustChangePassword?: boolean;
}

export interface Session {
  accessToken: string;
  refreshToken: string;
  user: User;
}

export interface ClassSummary {
  id: string;
  name: string;
  room: string | null;
  studentCount: number;
  ready: boolean;
  /// Why participation can't be taken yet, when it can't.
  issue: string | null;
}

export interface Level {
  points: number;
  label: string;
}

export interface StudentRow {
  studentId: string;
  name: string;
  /// 0 to 4, or null when nothing has been tapped today.
  points: number | null;
  absent: boolean;
  comment: string | null;
}

export interface Remark {
  id: string;
  text: string;
}

export interface DayView {
  classId: string;
  className: string;
  date: string;
  levels: Level[];
  students: StudentRow[];
  comments: Remark[];
}
