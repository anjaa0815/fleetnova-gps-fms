import express from 'express';
import { getDashboardData } from '../controllers/dashboardController.js';
import { protect } from '../middleware/authMiddleware.js';
import { authorize } from '../middleware/roleMiddleware.js';

const router = express.Router();

// Analytics leverages the deep dashboard data aggregates
router.get('/', protect, authorize('admin', 'fleet_manager'), getDashboardData);

export default router;
