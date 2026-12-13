import { DataEngine } from '../models/dataEngine.js';
import { sameId } from '../utils/ids.js';
import { driverProfileOf } from '../utils/driverProfile.js';
import { WEIGH_STAGES, MAX_WEIGHT_KG, weighingSummary, checkSequence } from '../utils/weighing.js';

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max);

async function loadTrip(req, res) {
  const trip = await DataEngine.findById('trips', req.params.id);
  let allowed = Boolean(trip);
  if (trip && req.user.role === 'driver') {
    const profile = await driverProfileOf(req.user);
    allowed = Boolean(profile) && sameId(trip.driver, profile._id);
  }
  if (!allowed) {
    res.status(404).json({ success: false, message: 'Trip not found' });
    return null;
  }
  return trip;
}

// @desc Record (or correct) one weighbridge weighing of a trip: empty, loaded or unloaded
// @route PUT /api/trips/:id/weighing/:stage   body: { weightKg, place, ticketNo, at }
export const setWeighing = async (req, res, next) => {
  try {
    const { stage } = req.params;
    if (!WEIGH_STAGES.includes(stage)) {
      return res.status(400).json({ success: false, message: 'Unknown weighing: use empty, loaded or unloaded' });
    }
    const trip = await loadTrip(req, res);
    if (!trip) return null;

    const isDriver = req.user.role === 'driver';
    if (trip.status === 'Cancelled' || (isDriver && trip.status === 'Completed')) {
      return res.status(400).json({ success: false, message: 'This trip can no longer be weighed' });
    }

    const weightKg = Number(req.body?.weightKg);
    if (!Number.isFinite(weightKg) || weightKg <= 0 || weightKg > MAX_WEIGHT_KG) {
      return res.status(400).json({ success: false, message: 'Weight must be between 1 and 200000 kg' });
    }

    // drivers record the moment of pressing; managers may enter the time printed on the ticket
    let at = new Date();
    if (!isDriver && req.body?.at) {
      const given = new Date(req.body.at);
      if (Number.isNaN(given.getTime()) || given.getTime() > Date.now() + 24 * 3600 * 1000) {
        return res.status(400).json({ success: false, message: 'Invalid weighing time' });
      }
      at = given;
    }

    const next = {
      ...(trip.weighings || {}),
      [stage]: {
        weightKg: Math.round(weightKg * 100) / 100,
        at,
        place: clean(req.body?.place, 80),
        ticketNo: clean(req.body?.ticketNo, 40),
        by: clean(req.user.name, 80)
      }
    };
    const problem = checkSequence(next);
    if (problem) return res.status(400).json({ success: false, message: problem });

    await DataEngine.findByIdAndUpdate('trips', trip._id, { weighings: next });
    return res.status(200).json({ success: true, data: { weighings: next, summary: weighingSummary(next) } });
  } catch (error) {
    return next(error);
  }
};

// @desc Delete a wrong weighing (administrators and managers)
// @route DELETE /api/trips/:id/weighing/:stage
export const clearWeighing = async (req, res, next) => {
  try {
    const { stage } = req.params;
    if (!WEIGH_STAGES.includes(stage)) {
      return res.status(400).json({ success: false, message: 'Unknown weighing: use empty, loaded or unloaded' });
    }
    const trip = await loadTrip(req, res);
    if (!trip) return null;
    const next = { ...(trip.weighings || {}) };
    delete next[stage];
    await DataEngine.findByIdAndUpdate('trips', trip._id, { weighings: next });
    return res.status(200).json({ success: true, data: { weighings: next, summary: weighingSummary(next) } });
  } catch (error) {
    return next(error);
  }
};
