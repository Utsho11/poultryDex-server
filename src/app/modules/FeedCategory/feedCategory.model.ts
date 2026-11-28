import { Schema, model } from 'mongoose';
import { IFeedCategoryDoc } from './feedCategory.interface';

const feedCategorySchema = new Schema<IFeedCategoryDoc>(
  {
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm', required: true, index: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, trim: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    isActive: { type: Boolean, default: true },
  },
  {
    timestamps: true,
  }
);

feedCategorySchema.index({ farmId: 1, name: 1 }, { unique: true });

export const FeedCategory = model<IFeedCategoryDoc>('FeedCategory', feedCategorySchema);
export const FeedCategoryModel = FeedCategory;
