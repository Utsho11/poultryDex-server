import { Document, Types } from 'mongoose';
import { TExpenseCategory } from './expense.constant';

export type TExpenseType = 'feed' | 'other';

export interface IExpense {
  farmId: Types.ObjectId;
  batchId?: Types.ObjectId;
  workerId?: Types.ObjectId;
  expenseType: TExpenseType;
  category: TExpenseCategory;
  feedCategoryId?: Types.ObjectId;
  costPerBag?: number;
  amount: number;
  currency: string;
  date: string;
  note?: string;
  receiptUrl?: string;
  feedBags?: number;
  feedKg?: number;
  recordedBy: Types.ObjectId;
  createdAt: Date;
}

export interface IExpenseDoc extends IExpense, Document {}
