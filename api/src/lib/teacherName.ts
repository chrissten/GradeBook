/// How a teacher is named on a class: "Mr Stehno" when the account has a title, otherwise the full
/// name. Used wherever a class lists who teaches it (the class tiles, the family screens, the
/// dropbox, plan emails, reports), so one title on the account is all it takes.
export function teacherName(teacher: { firstName: string; lastName: string; honorific?: string | null }) {
  const title = teacher.honorific?.trim();
  return title ? `${title} ${teacher.lastName}`.trim() : `${teacher.firstName} ${teacher.lastName}`.trim();
}

/// What a person may be called by: kept short so it reads as a title, never a sentence.
export const HONORIFIC_MAX = 20;
