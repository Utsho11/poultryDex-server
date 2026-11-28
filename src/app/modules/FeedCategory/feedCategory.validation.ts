import { z } from 'zod';

export const createFeedCategoryValidationSchema = z.object({
  name: z.string({ required_error: 'Feed category name is required' }).min(1, 'Category name cannot be empty').max(100),
  description: z.string().optional(),
});

export const updateFeedCategoryValidationSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  description: z.string().optional(),
  isActive: z.boolean().optional(),
});

export const FeedCategoryValidation = {
  create: createFeedCategoryValidationSchema,
  update: updateFeedCategoryValidationSchema,
};
