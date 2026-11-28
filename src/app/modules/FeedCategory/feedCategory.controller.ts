import { Request, Response } from 'express';
import httpStatus from 'http-status';
import { catchAsync } from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { FeedCategoryServices } from './feedCategory.service';

const createFeedCategory = catchAsync(async (req: Request, res: Response) => {
  const farmId = req.farmId as string;
  const userId = (req.user?.userId || req.user?.id) as string;
  const result = await FeedCategoryServices.createFeedCategory(farmId, userId, req.body);

  sendResponse(res, {
    statusCode: httpStatus.CREATED,
    success: true,
    message: 'Feed category created successfully',
    data: result,
  });
});

const getFeedCategories = catchAsync(async (req: Request, res: Response) => {
  const farmId = req.farmId as string;
  const result = await FeedCategoryServices.getFeedCategories(farmId);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Feed categories retrieved successfully',
    data: result,
  });
});

const updateFeedCategory = catchAsync(async (req: Request, res: Response) => {
  const farmId = req.farmId as string;
  const { id } = req.params;
  const result = await FeedCategoryServices.updateFeedCategory(id, farmId, req.body);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Feed category updated successfully',
    data: result,
  });
});

const deleteFeedCategory = catchAsync(async (req: Request, res: Response) => {
  const farmId = req.farmId as string;
  const { id } = req.params;
  const result = await FeedCategoryServices.deleteFeedCategory(id, farmId);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: result.message,
    data: result,
  });
});

export const FeedCategoryControllers = {
  createFeedCategory,
  getFeedCategories,
  updateFeedCategory,
  deleteFeedCategory,
};
