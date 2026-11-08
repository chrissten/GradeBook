/// The school's colours, the same ones the website uses (web/src/styles.css).
export const colors = {
  navy: '#073336',
  navyMid: '#324b4d',
  navyLight: '#4a6b6d',
  cream: '#f1f1e6',
  white: '#ffffff',
  text: '#1a1a18',
  textMid: '#4a4540',
  textLight: '#7d9294',
  border: '#d6d1c7',
  good: '#15803d',
  missing: '#b91c1c',
  absent: '#b45309',
  gold: '#573e31',
};

/// One colour per tap, best to worst, so a column of rows reads at a glance.
export const levelColors: Record<number, string> = {
  4: '#15803d',
  3: '#4d8f3a',
  2: '#b8860b',
  1: '#c2570c',
  0: '#b91c1c',
};

export const radius = 10;
