import mongoose from 'mongoose';
import httpStatus from 'http-status';
import AppError from '../../errors/AppError';
import { FeedCategory } from './feedCategory.model';
import { Farm } from '../Farm/farm.model';
import { Expense } from '../Expense/expense.model';
import { FeedStock } from '../FeedStock/feedStock.model';
import { DEFAULT_FEED_CATEGORIES } from './feedCategory.constant';

const createFeedCategory = async (farmId: string, userId: string, payload: { name: string; description?: string }) => {
  const normalizedName = payload.name.trim();

  const existing = await FeedCategory.findOne({
    farmId,
    name: { $regex: new RegExp(`^${normalizedName}$`, 'i') },
  });

  if (existing) {
    if (!existing.isActive) {
      existing.isActive = true;
      if (payload.description !== undefined) existing.description = payload.description;
      await existing.save();
      return existing;
    }
    throw new AppError(httpStatus.CONFLICT, `A feed category named "${normalizedName}" already exists in this farm.`);
  }

  const category = await FeedCategory.create({
    farmId,
    name: normalizedName,
    description: payload.description,
    createdBy: userId,
    isActive: true,
  });

  return category;
};

const getFeedCategories = async (farmId: string) => {
  let categories = await FeedCategory.find({ farmId, isActive: true }).sort({ name: 1 });

  // If no categories exist yet for this farm, auto-seed defaults based on farm animal type
  if (categories.length === 0) {
    const farm = await Farm.findById(farmId);
    const animalType = (farm?.animalType || 'poultry').toLowerCase();
    const defaults = DEFAULT_FEED_CATEGORIES[animalType] || DEFAULT_FEED_CATEGORIES['poultry'];

    const docs = defaults.map((name) => ({
      farmId,
      name,
      description: `Default ${animalType} feed category`,
      createdBy: farm?.ownerId || new mongoose.Types.ObjectId(),
      isActive: true,
    }));

    try {
      await FeedCategory.insertMany(docs, { ordered: false });
      categories = await FeedCategory.find({ farmId, isActive: true }).sort({ name: 1 });
    } catch {
      // In case of parallel inserts, re-fetch
      categories = await FeedCategory.find({ farmId, isActive: true }).sort({ name: 1 });
    }
  }

  return categories;
};

const updateFeedCategory = async (id: string, farmId: string, payload: { name?: string; description?: string; isActive?: boolean }) => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(httpStatus.NOT_FOUND, 'Feed category not found');
  }

  const category = await FeedCategory.findOne({ _id: id, farmId });
  if (!category) {
    throw new AppError(httpStatus.NOT_FOUND, 'Feed category not found in this farm');
  }

  if (payload.name) {
    const normalizedName = payload.name.trim();
    const existing = await FeedCategory.findOne({
      _id: { $ne: id },
      farmId,
      name: { $regex: new RegExp(`^${normalizedName}$`, 'i') },
    });
    if (existing) {
      throw new AppError(httpStatus.CONFLICT, `Another category named "${normalizedName}" already exists.`);
    }
    category.name = normalizedName;
  }

  if (payload.description !== undefined) {
    category.description = payload.description;
  }

  if (payload.isActive !== undefined) {
    category.isActive = payload.isActive;
  }

  await category.save();
  return category;
};

const deleteFeedCategory = async (id: string, farmId: string) => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(httpStatus.NOT_FOUND, 'Feed category not found');
  }

  const category = await FeedCategory.findOne({ _id: id, farmId });
  if (!category) {
    throw new AppError(httpStatus.NOT_FOUND, 'Feed category not found in this farm');
  }

  // Check if any expenses or feed stocks are currently referencing this category
  const [expenseCount, stockCount] = await Promise.all([
    Expense.countDocuments({ farmId, feedCategoryId: id }),
    FeedStock.countDocuments({ farmId, feedCategoryId: id }),
  ]);

  if (expenseCount > 0 || stockCount > 0) {
    // Soft delete to protect financial/stock integrity
    category.isActive = false;
    await category.save();
    return {
      message: 'Feed category deactivated successfully (referenced in existing records)',
      id,
      softDeleted: true,
    };
  }

  await FeedCategory.deleteOne({ _id: id, farmId });
  return { message: 'Feed category deleted successfully', id };
};

export const FeedCategoryServices = {
  createFeedCategory,
  getFeedCategories,
  updateFeedCategory,
  deleteFeedCategory,
};
