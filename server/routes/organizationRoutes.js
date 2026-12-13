import express from 'express';
import { getMyOrganization, sendTestReport, updateMyOrganization } from '../controllers/organizationController.js';
import { protect } from '../middleware/authMiddleware.js';
import { authorize } from '../middleware/roleMiddleware.js';

const router = express.Router();

router.get('/', protect, getMyOrganization);
router.put('/', protect, authorize('admin'), updateMyOrganization);
router.post('/report/test', protect, authorize('admin'), sendTestReport);

export default router;
