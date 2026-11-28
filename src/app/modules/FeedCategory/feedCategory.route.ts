import express from 'express';
import { FeedCategoryControllers } from './feedCategory.controller';
import auth from '../../middlewares/auth';
import resolveTenant from '../../middlewares/tenant';
import validateRequest from '../../middlewares/validateRequest';
import { FeedCategoryValidation } from './feedCategory.validation';

const router = express.Router();

router.use(auth());
router.use(resolveTenant);

router.get('/', FeedCategoryControllers.getFeedCategories);

// Only farm owner and manager can create, update, and delete feed categories
router.post(
  '/',
  auth('owner', 'manager'),
  validateRequest(FeedCategoryValidation.create),
  FeedCategoryControllers.createFeedCategory
);

router.patch(
  '/:id',
  auth('owner', 'manager'),
  validateRequest(FeedCategoryValidation.update),
  FeedCategoryControllers.updateFeedCategory
);

router.delete('/:id', auth('owner', 'manager'), FeedCategoryControllers.deleteFeedCategory);

export const FeedCategoryRoutes = router;
