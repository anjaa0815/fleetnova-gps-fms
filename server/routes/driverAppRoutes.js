import express from 'express';
import { getDriverHome, postLocation, sendSos, cancelSos } from '../controllers/driverAppController.js';
import { protect } from '../middleware/authMiddleware.js';
import { authorize } from '../middleware/roleMiddleware.js';

const router = express.Router();

router.get('/home', protect, authorize('driver'), getDriverHome);
router.post('/location', protect, authorize('driver'), postLocation);
router.post('/sos', protect, authorize('driver'), sendSos);
router.post('/sos/cancel', protect, authorize('driver'), cancelSos);

export default router;
