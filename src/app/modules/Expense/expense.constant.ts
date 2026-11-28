export const EXPENSE_CATEGORY = {
  feed: 'feed',
  medicine: 'medicine',
  labor: 'labor',
  utility: 'utility',
  equipment: 'equipment',
  other: 'other',
} as const;

export type TExpenseCategory = keyof typeof EXPENSE_CATEGORY;

export const OTHER_EXPENSE_CATEGORIES = [
  'medicine',
  'labor',
  'utility',
  'equipment',
  'other',
] as const;

export type TOtherExpenseCategory = typeof OTHER_EXPENSE_CATEGORIES[number];

export const expenseSearchableFields = ['note', 'date'];
