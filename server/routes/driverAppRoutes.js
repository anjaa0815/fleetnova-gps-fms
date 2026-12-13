import express from 'express';
import { getDriverHome } from '../controllers/driverAppController.js';
import { protect } from '../middleware/authMiddleware.js';
import { authorize } from '../middleware/roleMiddleware.js';

const router = express.Router();

router.get('/home', protect, authorize('driver'), getDriverHome);

export default router;
