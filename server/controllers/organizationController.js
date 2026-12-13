import { invalidateOrganization } from '../gps/lookupCache.js';
import { invalidateGeofences } from '../gps/geofenceCache.js';
import { runWithTenant } from '../middleware/tenantContext.js';
import { DataEngine } from '../models/dataEngine.js';
import { PLAN_IDS, ORG_STATUSES } from '../config/plans.js';
import { sendReport } from '../reports/autoReport.js';
import { currentReportKey, periodFor } from '../reports/reportPeriod.js';
import {
  DELIVERY_TYPES,
  MAX_REPORT_RECIPIENTS,
  autoTripSettings,
  REPORT_FREQUENCIES,
  ServiceError,
  checkDeviceLimit,
  createOrganizationWithAdmin,
  planLimits,
  reportSettings,
  serializeOrg,
  serializeUser
} from '../services/organizationService.js';

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const recentReportTests = new Map(); // organization id -> time of the last test report

async function usageFor(orgId) {
  const [users, vehicles, drivers] = await Promise.all([
    DataEngine.countDocuments('users', { orgId }),
    DataEngine.countDocuments('vehicles', { orgId }),
    DataEngine.countDocuments('drivers', { orgId })
  ]);
  return { users, vehicles, drivers };
}

// ---------------------------------------------------------------------------
// Current organization (organization users)
// ---------------------------------------------------------------------------

// @route GET /api/organization
export const getMyOrganization = async (req, res, next) => {
  try {
    if (!req.org) {
      return res.status(403).json({ success: false, message: 'Platform accounts do not belong to an organization' });
    }
    return res.status(200).json({
      success: true,
      data: {
        ...serializeOrg(req.org),
        limits: planLimits(req.org),
        usage: await usageFor(req.org._id)
      }
    });
  } catch (error) {
    next(error);
  }
};

// @route PUT /api/organization (organization admin)
export const updateMyOrganization = async (req, res, next) => {
  try {
    if (!req.org) {
      return res.status(403).json({ success: false, message: 'Platform accounts do not belong to an organization' });
    }

    const { name, contactEmail, contactPhone, address, branding, settings } = req.body;
    const update = {};

    if (name !== undefined) {
      if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100) {
        return res.status(400).json({ success: false, message: 'Organization name must be between 2 and 100 characters' });
      }
      update.name = name.trim();
    }
    if (contactEmail !== undefined) update.contactEmail = String(contactEmail).trim().slice(0, 200);
    if (contactPhone !== undefined) update.contactPhone = String(contactPhone).trim().slice(0, 50);
    if (address !== undefined) update.address = String(address).trim().slice(0, 300);

    if (settings !== undefined && settings.delivery !== undefined) {
      const d = settings.delivery;
      const current = { ...(req.org.settings?.delivery || {}) };
      if (d.types !== undefined && (!Array.isArray(d.types) || !d.types.every((t) => DELIVERY_TYPES.includes(t)))) {
        return res.status(400).json({ success: false, message: 'Invalid alert types' });
      }
      if (d.language !== undefined && !['mn', 'en'].includes(d.language)) {
        return res.status(400).json({ success: false, message: 'Invalid language' });
      }
      update.settings = {
        ...(req.org.settings || {}),
        ...(update.settings || {}),
        delivery: {
          email: d.email !== undefined ? Boolean(d.email) : Boolean(current.email),
          sms: d.sms !== undefined ? Boolean(d.sms) : Boolean(current.sms),
          types: d.types !== undefined ? [...new Set(d.types)] : current.types || [...DELIVERY_TYPES],
          language: d.language !== undefined ? d.language : current.language || 'mn'
        }
      };
    }

    if (settings !== undefined && settings.speedLimitKmh !== undefined) {
      const limit = Number(settings.speedLimitKmh);
      if (!Number.isInteger(limit) || limit < 0 || limit > 300) {
        return res.status(400).json({ success: false, message: 'Speed limit must be a whole number between 0 and 300 km/h' });
      }
      update.settings = { ...(req.org.settings || {}), ...(update.settings || {}), speedLimitKmh: limit };
    }

    if (settings !== undefined && settings.idleFuelLph !== undefined) {
      const lph = Number(settings.idleFuelLph);
      if (!Number.isFinite(lph) || lph < 0 || lph > 50) {
        return res.status(400).json({ success: false, message: 'Idle fuel use must be between 0 and 50 litres per hour' });
      }
      update.settings = { ...(req.org.settings || {}), ...(update.settings || {}), idleFuelLph: lph };
    }

    if (settings !== undefined && settings.mapTilerKey !== undefined) {
      const key = String(settings.mapTilerKey || '').trim();
      if (!/^[A-Za-z0-9_-]{0,64}$/.test(key)) {
        return res.status(400).json({ success: false, message: 'The MapTiler key may only contain letters, digits, - and _' });
      }
      update.settings = { ...(req.org.settings || {}), ...(update.settings || {}), mapTilerKey: key };
    }

    if (settings !== undefined && settings.autoTrip !== undefined) {
      const a = settings.autoTrip || {};
      const current = autoTripSettings(req.org);
      const radius = a.radiusM !== undefined ? Number(a.radiusM) : current.radiusM;
      if (!Number.isInteger(radius) || radius < 50 || radius > 5000) {
        return res.status(400).json({ success: false, message: 'Arrival radius must be a whole number between 50 and 5000 metres' });
      }
      update.settings = {
        ...(req.org.settings || {}),
        ...(update.settings || {}),
        autoTrip: { enabled: a.enabled !== undefined ? Boolean(a.enabled) : current.enabled, radiusM: radius }
      };
    }

    if (settings !== undefined && settings.report !== undefined) {
      const r = settings.report || {};
      const current = reportSettings(req.org);
      if (r.frequency !== undefined && !REPORT_FREQUENCIES.includes(r.frequency)) {
        return res.status(400).json({ success: false, message: 'Report frequency must be daily or weekly' });
      }
      let recipients = current.recipients;
      if (r.recipients !== undefined) {
        const list = Array.isArray(r.recipients) ? r.recipients : String(r.recipients).split(/[,;\s]+/);
        recipients = [...new Set(list.map((e) => String(e).trim().toLowerCase()).filter(Boolean))];
        if (recipients.length > MAX_REPORT_RECIPIENTS || !recipients.every((e) => e.length <= 200 && EMAIL_RE.test(e))) {
          return res.status(400).json({ success: false, message: `Report recipients must be up to ${MAX_REPORT_RECIPIENTS} valid email addresses` });
        }
      }
      const enabled = r.enabled !== undefined ? Boolean(r.enabled) : current.enabled;
      const frequency = r.frequency !== undefined ? r.frequency : current.frequency;
      // switching it on (or changing the rhythm) starts with the next period: the report of the period that is
      // already over is not sent at once - "Send a test report" does that on demand
      const restart = (enabled && !current.enabled) || frequency !== current.frequency;
      update.settings = {
        ...(req.org.settings || {}),
        ...(update.settings || {}),
        report: {
          enabled,
          frequency,
          recipients,
          lastSentKey: restart ? currentReportKey(frequency) : req.org.settings?.report?.lastSentKey || ''
        }
      };
    }

    if (branding !== undefined) {
      const nextBranding = { ...(req.org.branding || {}) };
      if (branding.primaryColor !== undefined) {
        if (!HEX_COLOR.test(branding.primaryColor)) {
          return res.status(400).json({ success: false, message: 'Primary color must be a hex color like #2563eb' });
        }
        nextBranding.primaryColor = branding.primaryColor;
      }
      if (branding.logoUrl !== undefined) {
        const url = String(branding.logoUrl).trim();
        if (url && (!/^https:\/\//i.test(url) || url.length > 500)) {
          return res.status(400).json({ success: false, message: 'Logo URL must be an https:// link' });
        }
        nextBranding.logoUrl = url;
      }
      update.branding = nextBranding;
    }

    const org = await DataEngine.findByIdAndUpdate('organizations', req.org._id, update);
    invalidateOrganization(req.org._id);
    return res.status(200).json({
      success: true,
      message: 'Organization updated successfully',
      data: { ...serializeOrg(org), limits: planLimits(org), usage: await usageFor(org._id) }
    });
  } catch (error) {
    next(error);
  }
};

// ---------------------------------------------------------------------------
// Public branding for per-organization login pages
// ---------------------------------------------------------------------------

// @route GET /api/public/organizations/:slug
export const getPublicOrganization = async (req, res, next) => {
  try {
    const org = await DataEngine.findOne('organizations', { slug: String(req.params.slug).toLowerCase() });
    if (!org || org.status !== 'active') {
      return res.status(404).json({ success: false, message: 'Organization not found' });
    }
    return res.status(200).json({
      success: true,
      data: { name: org.name, slug: org.slug, branding: serializeOrg(org).branding }
    });
  } catch (error) {
    next(error);
  }
};

// ---------------------------------------------------------------------------
// Platform administration (super admin)
// ---------------------------------------------------------------------------

// @route GET /api/platform/organizations
export const listOrganizations = async (req, res, next) => {
  try {
    const orgs = await DataEngine.find('organizations');
    const data = await Promise.all(
      orgs.map(async (org) => ({ ...serializeOrg(org), limits: planLimits(org), usage: await usageFor(org._id) }))
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

// @route POST /api/platform/organizations
export const createOrganization = async (req, res, next) => {
  try {
    const { organizationName, plan = 'trial', deviceLimit, adminName, adminEmail, adminPassword, adminPhone = '' } = req.body;
    const { org, user } = await createOrganizationWithAdmin({
      organizationName,
      plan,
      deviceLimit,
      admin: { name: adminName, email: adminEmail, password: adminPassword, phone: adminPhone }
    });
    return res.status(201).json({
      success: true,
      message: 'Organization created successfully',
      data: { organization: serializeOrg(org), admin: serializeUser(user) }
    });
  } catch (error) {
    next(error);
  }
};

// @route PUT /api/platform/organizations/:id
export const updateOrganization = async (req, res, next) => {
  try {
    const { name, status, plan, deviceLimit, trialEndsAt, planExpiresAt } = req.body;
    const update = {};

    // renaming keeps the slug, so the organization's login address (?org=...) does not change
    if (name !== undefined) {
      const trimmed = typeof name === 'string' ? name.trim() : '';
      if (trimmed.length < 2 || trimmed.length > 100) throw new ServiceError('Organization name must be between 2 and 100 characters');
      update.name = trimmed;
    }

    if (status !== undefined) {
      if (!ORG_STATUSES.includes(status)) throw new ServiceError('Invalid status');
      update.status = status;
    }
    if (plan !== undefined) {
      if (!PLAN_IDS.includes(plan)) throw new ServiceError('Invalid plan');
      update.plan = plan;
      // the number of devices belongs to the per-GPS plan only
      update.deviceLimit = plan === 'gps' ? checkDeviceLimit(deviceLimit) : null;
      if (plan !== 'trial') update.trialEndsAt = null;
      // a plan assigned by the platform owner has no end date unless one is given below
      update.planExpiresAt = null;
    }
    if (plan === undefined && deviceLimit !== undefined) {
      const current = await DataEngine.findById('organizations', req.params.id);
      if (!current) return res.status(404).json({ success: false, message: 'Organization not found' });
      if (current.plan !== 'gps') throw new ServiceError('The number of GPS devices only applies to the per-GPS plan');
      update.deviceLimit = checkDeviceLimit(deviceLimit);
    }
    if (planExpiresAt !== undefined) {
      if (planExpiresAt === null || planExpiresAt === '') update.planExpiresAt = null;
      else {
        const date = new Date(planExpiresAt);
        if (Number.isNaN(date.getTime())) throw new ServiceError('Invalid plan end date');
        update.planExpiresAt = date.toISOString();
      }
    }
    if (trialEndsAt !== undefined) {
      const date = new Date(trialEndsAt);
      if (Number.isNaN(date.getTime())) throw new ServiceError('Invalid trial end date');
      update.trialEndsAt = date.toISOString();
    }

    const org = await DataEngine.findByIdAndUpdate('organizations', req.params.id, update);
    invalidateOrganization(req.params.id);
    if (!org) return res.status(404).json({ success: false, message: 'Organization not found' });

    return res.status(200).json({
      success: true,
      message: 'Organization updated successfully',
      data: { ...serializeOrg(org), limits: planLimits(org), usage: await usageFor(org._id) }
    });
  } catch (error) {
    next(error);
  }
};

// Everything an organization owns, in the order it is removed (users last). Invoices stay: they are the payment history.
const ORGANIZATION_DATA = ['positions', 'commands', 'deliveries', 'notifications', 'geofences', 'trips', 'fuels', 'maintenances', 'expenses', 'devices', 'vehicles', 'drivers', 'users'];

// @route DELETE /api/platform/organizations/:id   { confirmName }
// Permanent. Only a suspended organization, only when its exact name is typed, never while a payment is still open.
// Its data and users are deleted; its invoices and the log of what the platform owner did there are kept.
export const deleteOrganization = async (req, res, next) => {
  try {
    const org = await DataEngine.findById('organizations', req.params.id);
    if (!org) return res.status(404).json({ success: false, message: 'Organization not found' });
    if (org.status !== 'suspended') {
      return res.status(400).json({ success: false, message: 'Suspend the organization first. Only a suspended organization can be deleted.' });
    }
    if (typeof req.body?.confirmName !== 'string' || req.body.confirmName.trim() !== org.name) {
      return res.status(400).json({ success: false, message: 'Type the exact name of the organization to confirm' });
    }

    const orgContext = { orgId: String(org._id) };
    const invoices = await runWithTenant(orgContext, () => DataEngine.find('invoices'));
    if (invoices.some((i) => i.status === 'pending' && new Date(i.expiresAt).getTime() > Date.now())) {
      return res.status(400).json({ success: false, message: 'The organization has an unpaid payment request. Wait until it expires, or until it is paid.' });
    }

    // the invoices outlive the organization, so they keep its name
    await runWithTenant(orgContext, async () => {
      for (const invoice of invoices) {
        if (!invoice.orgName) await DataEngine.findByIdAndUpdate('invoices', invoice._id, { orgName: org.name });
      }
    });

    const removed = {};
    await runWithTenant(orgContext, async () => {
      for (const collection of ORGANIZATION_DATA) removed[collection] = await DataEngine.deleteMany(collection, {});
    });
    await DataEngine.findByIdAndDelete('organizations', org._id);
    invalidateOrganization(org._id);
    invalidateGeofences(org._id);

    await DataEngine.create('auditLogs', {
      actor: req.user._id,
      actorEmail: req.user.email,
      orgId: org._id,
      orgName: org.name,
      method: 'DELETE',
      path: `/api/platform/organizations/${org._id}`,
      status: 200,
      ip: String(req.ip || '')
    });
    console.log(`[Platform] ${req.user.email} deleted the organization "${org.name}": ${JSON.stringify(removed)}`);
    return res.status(200).json({ success: true, message: 'Organization deleted', data: { removed } });
  } catch (error) {
    return next(error);
  }
};

// @desc Send the latest finished period's GPS report to the signed-in administrator now (to see what it looks like)
// @route POST /api/organization/report/test (organization admin)
export const sendTestReport = async (req, res, next) => {
  try {
    if (!req.org) {
      return res.status(403).json({ success: false, message: 'Platform accounts do not belong to an organization' });
    }
    const key = String(req.org._id);
    if (Date.now() - (recentReportTests.get(key) || 0) < 15 * 1000) {
      return res.status(429).json({ success: false, message: 'Please wait a few seconds before sending another test' });
    }
    recentReportTests.set(key, Date.now());

    const frequency = reportSettings(req.org).frequency;
    const queued = await sendReport({
      org: req.org,
      frequency,
      period: periodFor(frequency),
      to: { email: req.user.email, userId: req.user._id }
    });
    if (queued === 0) {
      return res.status(429).json({ success: false, message: 'Daily limit of your plan reached' });
    }
    return res.status(200).json({ success: true, message: 'The test report is on its way to your email address' });
  } catch (error) {
    return next(error);
  }
};
