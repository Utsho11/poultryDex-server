import mongoose from 'mongoose';
import httpStatus from 'http-status';
import AppError from '../../errors/AppError';
import { Expense } from './expense.model';
import { Batch, BatchWorker } from '../Batch/batch.model';
import { FeedCategory } from '../FeedCategory/feedCategory.model';
import QueryBuilder from '../../builder/QueryBuilder';
import { expenseSearchableFields, OTHER_EXPENSE_CATEGORIES } from './expense.constant';

const getExpenses = async (farmId: string, query: Record<string, unknown>) => {
  const { batchId, category, type, feedCategoryId, from, to } = query;
  const filter: any = { farmId };

  if (batchId) {
    let bObjId: any;
    try {
      bObjId = new mongoose.Types.ObjectId(batchId as string);
    } catch {
      bObjId = batchId;
    }
    filter.$and = [{ $or: [{ batchId: bObjId }, { batchId: String(batchId) }] }];
  }

  // Filter by expenseType ('feed' or 'other')
  if (type) {
    filter.expenseType = type;
  }

  // Filter by feed category
  if (feedCategoryId) {
    filter.feedCategoryId = feedCategoryId;
  }

  if (category) {
    if (category === 'feed') {
      filter.$or = [{ category: 'feed' }, { expenseType: 'feed' }];
    } else {
      filter.category = category;
    }
  }

  if (from || to) {
    filter.date = {};
    if (from) filter.date.$gte = from;
    if (to) filter.date.$lte = to;
  }

  const expenseQuery = new QueryBuilder(
    Expense.find(filter)
      .populate('workerId', 'name email phone')
      .populate('feedCategoryId', 'name description isActive')
      .sort({ date: -1, createdAt: -1 }),
    query
  )
    .search(expenseSearchableFields)
    .filter()
    .sort()
    .paginate()
    .fields();

  return await expenseQuery.modelQuery;
};

const createExpense = async (farmId: string, userId: string, payload: any) => {
  const {
    batchId,
    workerId,
    expenseType: rawExpenseType,
    category: rawCategory,
    feedCategoryId,
    costPerBag,
    amount,
    currency,
    date,
    note,
    receiptUrl,
    feedBags,
    feedKg,
  } = payload;

  const isFeed = rawExpenseType === 'feed' || rawCategory === 'feed';
  const expenseType = isFeed ? 'feed' : 'other';
  const category = isFeed ? 'feed' : rawCategory || 'other';

  if (!isFeed && batchId) {
    if (!mongoose.Types.ObjectId.isValid(batchId)) {
      throw new AppError(httpStatus.NOT_FOUND, 'Invalid flock/batch ID.');
    }
    const batch = await Batch.findOne({ _id: batchId, farmId });
    if (!batch) {
      throw new AppError(httpStatus.NOT_FOUND, 'Selected flock/batch not found in this firm.');
    }
  }

  let validatedFeedCategoryId: mongoose.Types.ObjectId | undefined;
  let computedBags = feedBags !== undefined ? Number(feedBags) : undefined;
  let computedKg = feedKg !== undefined ? Number(feedKg) : undefined;
  let computedCostPerBag = costPerBag !== undefined ? Number(costPerBag) : undefined;

  if (isFeed) {
    // Feed expense must have a feed category selected
    if (!feedCategoryId) {
      throw new AppError(
        httpStatus.BAD_REQUEST,
        'Feed category selection is required when recording feed expenses. Please select a feed category.'
      );
    }

    if (!mongoose.Types.ObjectId.isValid(feedCategoryId)) {
      throw new AppError(httpStatus.BAD_REQUEST, 'Invalid feed category identifier.');
    }

    const feedCategory = await FeedCategory.findOne({ _id: feedCategoryId, farmId });
    if (!feedCategory) {
      throw new AppError(httpStatus.NOT_FOUND, 'Selected feed category not found in this firm.');
    }
    validatedFeedCategoryId = feedCategory._id as mongoose.Types.ObjectId;

    if (computedBags && !computedKg) {
      computedKg = computedBags * 50;
    }
    if (computedBags && !computedCostPerBag && amount) {
      computedCostPerBag = Math.round((Number(amount) / computedBags) * 100) / 100;
    }
  } else {
    // Validate other expense category
    if (!OTHER_EXPENSE_CATEGORIES.includes(category as any)) {
      throw new AppError(
        httpStatus.BAD_REQUEST,
        `Invalid category for other expense. Must be one of: ${OTHER_EXPENSE_CATEGORIES.join(', ')}`
      );
    }

    if (category === 'labor') {
      if (!batchId) {
        throw new AppError(httpStatus.BAD_REQUEST, 'Batch selection is required for labor expenses.');
      }
      const assignedWorkersCount = await BatchWorker.countDocuments({ batchId, farmId });
      if (assignedWorkersCount === 0) {
        throw new AppError(
          httpStatus.BAD_REQUEST,
          'Cannot add labor expense to this batch because no workers are assigned. Please assign a worker first.'
        );
      }
      if (!workerId) {
        throw new AppError(httpStatus.BAD_REQUEST, 'Worker selection is required for labor expenses.');
      }
      const isWorkerAssigned = await BatchWorker.exists({ batchId, workerId, farmId });
      if (!isWorkerAssigned) {
        throw new AppError(httpStatus.BAD_REQUEST, 'The selected worker is not assigned to this flock.');
      }
    }
  }

  const expense = new Expense({
    farmId,
    batchId: isFeed ? undefined : batchId || undefined,
    workerId: category === 'labor' ? workerId : undefined,
    expenseType,
    category,
    feedCategoryId: validatedFeedCategoryId,
    costPerBag: computedCostPerBag,
    amount: Number(amount),
    currency: currency || 'BDT',
    date,
    note,
    receiptUrl,
    feedBags: computedBags,
    feedKg: computedKg,
    recordedBy: userId,
  });

  await expense.save();
  return await Expense.findById(expense._id)
    .populate('workerId', 'name email phone')
    .populate('feedCategoryId', 'name description isActive');
};

const updateExpense = async (id: string, farmId: string, payload: any) => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(httpStatus.NOT_FOUND, 'Expense record not found');
  }

  const expense = await Expense.findOne({ _id: id, farmId });
  if (!expense) {
    throw new AppError(httpStatus.NOT_FOUND, 'Expense record not found');
  }

  const {
    batchId,
    workerId,
    expenseType,
    category,
    feedCategoryId,
    costPerBag,
    amount,
    date,
    note,
    receiptUrl,
    feedBags,
    feedKg,
  } = payload;

  const targetExpenseType = expenseType !== undefined ? expenseType : expense.expenseType;
  const isFeed = targetExpenseType === 'feed' || category === 'feed';
  const targetCategory = isFeed ? 'feed' : category !== undefined ? category : expense.category;
  const targetBatchId = isFeed ? undefined : batchId !== undefined ? batchId : expense.batchId;

  if (!isFeed && targetBatchId) {
    if (!mongoose.Types.ObjectId.isValid(String(targetBatchId))) {
      throw new AppError(httpStatus.NOT_FOUND, 'Invalid flock/batch ID.');
    }
    const batch = await Batch.findOne({ _id: targetBatchId, farmId });
    if (!batch) {
      throw new AppError(httpStatus.NOT_FOUND, 'Selected flock/batch not found in this firm.');
    }
  }

  if (isFeed) {
    expense.expenseType = 'feed';
    expense.category = 'feed';
    expense.batchId = undefined;

    const targetFeedCatId = feedCategoryId !== undefined ? feedCategoryId : expense.feedCategoryId;
    if (!targetFeedCatId) {
      throw new AppError(httpStatus.BAD_REQUEST, 'Feed category selection is required for feed expenses.');
    }
    const feedCategory = await FeedCategory.findOne({ _id: targetFeedCatId, farmId });
    if (!feedCategory) {
      throw new AppError(httpStatus.NOT_FOUND, 'Selected feed category not found in this firm.');
    }
    expense.feedCategoryId = feedCategory._id as mongoose.Types.ObjectId;

    if (costPerBag !== undefined) expense.costPerBag = Number(costPerBag);
    if (feedBags !== undefined) {
      expense.feedBags = Number(feedBags);
      if (feedKg === undefined) {
        expense.feedKg = Number(feedBags) * 50;
      }
    }
    if (feedKg !== undefined) expense.feedKg = Number(feedKg);
  } else {
    expense.expenseType = 'other';
    expense.category = targetCategory;
    expense.feedCategoryId = undefined;

    if (targetCategory === 'labor') {
      if (!targetBatchId) {
        throw new AppError(httpStatus.BAD_REQUEST, 'Batch selection is required for labor expenses.');
      }
      const assignedWorkersCount = await BatchWorker.countDocuments({ batchId: targetBatchId, farmId });
      if (assignedWorkersCount === 0) {
        throw new AppError(httpStatus.BAD_REQUEST, 'Cannot assign labor expense to a batch without assigned workers.');
      }
      const targetWorkerId = workerId !== undefined ? workerId : expense.workerId;
      if (targetWorkerId) {
        const isWorkerAssigned = await BatchWorker.exists({ batchId: targetBatchId, workerId: targetWorkerId, farmId });
        if (!isWorkerAssigned) {
          throw new AppError(httpStatus.BAD_REQUEST, 'The selected worker is not assigned to this flock.');
        }
        expense.workerId = targetWorkerId as any;
      }
    } else {
      expense.workerId = undefined;
    }
  }

  if (batchId !== undefined) expense.batchId = batchId ? (batchId as any) : undefined;
  if (amount !== undefined) expense.amount = Number(amount);
  if (date !== undefined) expense.date = date;
  if (note !== undefined) expense.note = note;
  if (receiptUrl !== undefined) expense.receiptUrl = receiptUrl;

  await expense.save();
  return await Expense.findById(expense._id)
    .populate('workerId', 'name email phone')
    .populate('feedCategoryId', 'name description isActive');
};

const deleteExpense = async (id: string, farmId: string) => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(httpStatus.NOT_FOUND, 'Expense record not found');
  }

  const expense = await Expense.findOneAndDelete({ _id: id, farmId });
  if (!expense) {
    throw new AppError(httpStatus.NOT_FOUND, 'Expense record not found');
  }

  return { message: 'Expense deleted successfully', id };
};

export const ExpenseServices = {
  getExpenses,
  createExpense,
  updateExpense,
  deleteExpense,
};
