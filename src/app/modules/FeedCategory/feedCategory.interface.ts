import { Document, Types } from 'mongoose';

export interface IFeedCategory {
  farmId: Types.ObjectId;
  name: string;
  description?: string;
  createdBy: Types.ObjectId;
  isActive: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface IFeedCategoryDoc extends IFeedCategory, Document {}
