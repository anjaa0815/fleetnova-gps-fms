import express from 'express';
import { getPublicOrganization } from '../controllers/organizationController.js';
import { getPublicTracking } from '../controllers/trackingLinkController.js';
import { publicLimiter } from '../middleware/rateLimit.js';

const router = express.Router();

router.get('/organizations/:slug', publicLimiter, getPublicOrganization);

router.get('/track/:token', publicLimiter, getPublicTracking);

export default router;
