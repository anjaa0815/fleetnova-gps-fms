import mongoose from 'mongoose';

const organizationSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, 'Organization name is required'], trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    status: { type: String, enum: ['active', 'suspended'], default: 'active' },
    plan: { type: String, enum: ['trial', 'basic', 'pro', 'gps', 'enterprise'], default: 'trial' },
    // per-GPS plan: how many GPS devices the organization has paid for (the most it may register)
    deviceLimit: { type: Number, default: null, min: 0 },
    trialEndsAt: { type: Date, default: null },
    // end of the paid period (null = no expiry, e.g. enterprise / plans set by the platform owner)
    planExpiresAt: { type: Date, default: null },
    // invoices already turned into subscription time (keeps applying a paid invoice exactly-once)
    // bumped on every subscription change: the compare-and-set that keeps concurrent payments from overwriting each other
    subscriptionVersion: { type: Number, default: 0, select: false },
    appliedInvoiceIds: { type: [String], default: [], select: false },
    contactEmail: { type: String, default: '', trim: true },
    contactPhone: { type: String, default: '', trim: true },
    address: { type: String, default: '', trim: true },
    settings: {
      // 0 = speed alerts off
      speedLimitKmh: { type: Number, default: 0, min: 0, max: 300 },
      // litres per hour an idling engine burns (0 = use the default); prices the idling in the GPS report
      idleFuelLph: { type: Number, default: 0, min: 0, max: 50 },
      // MapTiler API key (public by nature: it is part of the tile URLs); unlocks the MapTiler base maps
      mapTilerKey: { type: String, default: '', trim: true, maxlength: 64 },
      // Trips start when the vehicle leaves the source and complete when it arrives at the destination
      autoTrip: {
        enabled: { type: Boolean, default: false },
        radiusM: { type: Number, default: 300, min: 50, max: 5000 } // used around a map point that has no geofence
      },
      // Scheduled GPS report by email (see server/reports/autoReport.js)
      report: {
        enabled: { type: Boolean, default: false },
        frequency: { type: String, enum: ['daily', 'weekly'], default: 'weekly' },
        recipients: { type: [String], default: [] }, // empty = every active administrator
        lastSentKey: { type: String, default: '' } // the period already sent (no double sends)
      },
      // External delivery (email / SMS) of alerts
      delivery: {
        email: { type: Boolean, default: false },
        sms: { type: Boolean, default: false },
        types: { type: [String], default: ['speeding', 'geofence_enter', 'geofence_exit', 'fuel_drain'] },
        language: { type: String, enum: ['mn', 'en'], default: 'mn' }
      }
    },
    branding: {
      logoUrl: { type: String, default: '' },
      primaryColor: { type: String, default: '#2563eb' }
    }
  },
  { timestamps: true }
);

const Organization = mongoose.models.Organization || mongoose.model('Organization', organizationSchema);
export default Organization;
