import { DataEngine } from '../models/dataEngine.js';
import { runWithTenant } from '../middleware/tenantContext.js';
import { invalidateOrganization } from '../gps/lookupCache.js';
import { buildGpsReport } from '../controllers/gpsReportController.js';
import { deliveryUsage, planCap } from '../notify/dispatcher.js';
import { deliverySettings, reportSettings } from '../services/organizationService.js';
import { isReportDue, periodFor } from './reportPeriod.js';
import { renderReportEmail } from './reportEmail.js';

// Scheduled GPS report by email: every morning (daily) or every Monday morning (weekly) the organization's
// administrators get the numbers of the period that just ended. The calendar maths is in reportPeriod.js, the
// text in reportEmail.js.

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

// Who gets it: the listed addresses, or every active administrator / fleet manager
async function recipientsFor(org) {
  const listed = reportSettings(org).recipients;
  if (listed.length > 0) return listed.map((email) => ({ email, userId: null }));
  const users = await DataEngine.find('users', { status: 'active' });
  return users.filter((u) => ['admin', 'fleet_manager'].includes(u.role) && u.email).map((u) => ({ email: u.email, userId: u._id }));
}

// Builds the report for one organization and queues the emails. Must run inside the tenant context.
// Returns the number of emails queued. `to` overrides the recipients (the test send).
export async function sendReport({ org, frequency, period, to }) {
  const lang = deliverySettings(org).language;
  const report = await buildGpsReport({ from: period.from, to: period.to, org });
  const { subject, text } = renderReportEmail({ org, report, frequency, label: period.label, lang });

  const recipients = to ? [{ email: to.email, userId: to.userId || null }] : await recipientsFor(org);
  const cap = planCap(org, 'email');
  const usage = await deliveryUsage();
  let queued = 0;
  for (const r of recipients) {
    const base = { type: 'gps_report', channel: 'email', userId: r.userId, to: r.email, subject, text, attempts: 0, simulated: false };
    let doc;
    if (cap >= 0 && usage.email >= cap) {
      doc = { ...base, status: 'skipped', lastError: 'Daily limit of your plan reached' };
    } else {
      usage.email += 1;
      queued += 1;
      doc = { ...base, status: 'queued', nextAttemptAt: new Date().toISOString() };
    }
    // eslint-disable-next-line no-await-in-loop
    await DataEngine.create('deliveries', doc);
  }
  return queued;
}

const retryAt = new Map(); // organization id -> do not try again before (a failing report must not be rebuilt every tick)
let running = false;

// Sends every scheduled report that is due. Runs outside any request, so it sees all organizations.
export async function runAutoReports(now = Date.now()) {
  if (running) return 0;
  running = true;
  let sent = 0;
  try {
    const orgs = await DataEngine.find('organizations', {});
    for (const org of orgs) {
      const settings = reportSettings(org);
      if (org.status !== 'active' || !settings.enabled) continue;
      if (!isReportDue(org.settings?.report, now)) continue;
      const period = periodFor(settings.frequency, now);
      if ((retryAt.get(String(org._id)) || 0) > now) continue;

      try {
        // eslint-disable-next-line no-await-in-loop
        await runWithTenant({ orgId: String(org._id) }, () => sendReport({ org, frequency: settings.frequency, period }));
        // eslint-disable-next-line no-await-in-loop
        await DataEngine.findByIdAndUpdate('organizations', org._id, {
          settings: { ...(org.settings || {}), report: { ...(org.settings?.report || {}), lastSentKey: period.key } }
        });
        invalidateOrganization(org._id);
        retryAt.delete(String(org._id));
        sent += 1;
      } catch (error) {
        retryAt.set(String(org._id), now + 15 * 60 * 1000);
        console.error(`[Report] Scheduled report failed for organization ${org._id}: ${error.message}`);
      }
    }
  } finally {
    running = false;
  }
  return sent;
}

export function startReportWorker() {
  const interval = Number(process.env.REPORT_POLL_MS) || 5 * 60 * 1000;
  const run = () => runAutoReports().catch((error) => console.error(`[Report] Worker error: ${error.message}`));
  const first = setTimeout(run, Number(process.env.REPORT_FIRST_RUN_MS) || 30 * 1000);
  const timer = setInterval(run, interval);
  first.unref?.();
  timer.unref?.();
  return timer;
}
