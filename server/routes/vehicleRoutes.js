import express from 'express';
import {
  getVehicles,
  getVehicleById,
  createVehicle,
  updateVehicle,
  deleteVehicle
} from '../controllers/vehicleController.js';
import { protect } from '../middleware/authMiddleware.js';
import { authorize } from '../middleware/roleMiddleware.js';
import { serializeCreates } from '../middleware/serializeCreates.js';

const router = express.Router();

router.route('/')
  .get(protect, authorize('admin', 'fleet_manager'), getVehicles)
  .post(protect, authorize('admin', 'fleet_manager'), serializeCreates('vehicles'), createVehicle);

router.route('/:id')
  .get(protect, authorize('admin', 'fleet_manager'), getVehicleById)
  .put(protect, authorize('admin', 'fleet_manager'), updateVehicle)
  .delete(protect, authorize('admin', 'fleet_manager'), deleteVehicle);

export default router;
