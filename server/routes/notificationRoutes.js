import express from 'express';
import {
  getNotifications,
  getOpenSos,
  markAsRead,
  markAllAsRead
} from '../controllers/notificationController.js';
import { protect } from '../middleware/authMiddleware.js';
import { authorize } from '../middleware/roleMiddleware.js';

const router = express.Router();

router.get('/', protect, authorize('admin', 'fleet_manager'), getNotifications);
router.get('/sos', protect, authorize('admin', 'fleet_manager'), getOpenSos);
router.put('/read-all', protect, authorize('admin', 'fleet_manager'), markAllAsRead);
router.put('/:id/read', protect, authorize('admin', 'fleet_manager'), markAsRead);

export default router;
