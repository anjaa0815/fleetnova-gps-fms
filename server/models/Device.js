import mongoose from 'mongoose';

const deviceSchema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', default: null, index: true },
    name: { type: String, required: true, trim: true },
    // The IMEI is what a tracker identifies itself with, so it is unique across the whole platform
    imei: { type: String, required: true, unique: true, trim: true },
    protocol: { type: String, enum: ['teltonika', 'osmand', 'gt06', 'traccar', 'gpsgate'], default: 'teltonika' },
    // Set for devices imported from another platform ("gpsgate:<user id>")
    externalId: { type: String, default: undefined },
    vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'Vehicle', default: null },
    simNumber: { type: String, default: '', trim: true },
    // Shared secret for HTTP (OsmAnd) devices; Teltonika trackers identify with the IMEI only. Traccar-received
    // devices (protocol 'traccar') use Traccar's uniqueId as the identifier and need no secret here.
    secret: { type: String, default: undefined },
    // The vehicle has a relay that can cut the engine, wired and tested: only then engine commands are accepted
    immobilizer: { type: Boolean, default: false },
    lastSeenAt: { type: Date, default: null },
    // Alert engine state: geofences the device is currently inside, consecutive over-limit reports
    alertState: {
      initialized: { type: Boolean, default: false },
      inside: [String],
      overLimitCount: { type: Number, default: 0 },
      speedingAlerted: { type: Boolean, default: false },
      // tank-sensor drain detection: smoothing window and the level at the start of the standing period
      fuel: { type: mongoose.Schema.Types.Mixed, default: null }
    },
    // Sensors read from the tracker's IO elements (fuel level, temperature, ...): see server/gps/sensors.js
    sensors: {
      type: [
        {
          _id: false,
          ioId: Number,
          name: String,
          unit: String,
          kind: { type: String, default: 'value' },
          multiplier: { type: Number, default: 1 },
          offset: { type: Number, default: 0 },
          validMin: { type: Number, default: null },
          validMax: { type: Number, default: null },
          points: [{ _id: false, raw: Number, value: Number }]
        }
      ],
      default: []
    },
    // Latest raw IO elements reported by the tracker ({ "9": 2450, ... }) for the device data view
    lastIo: { type: mongoose.Schema.Types.Mixed, default: null },
    lastPosition: {
      lat: Number,
      lng: Number,
      speed: Number,
      heading: Number,
      altitude: Number,
      satellites: Number,
      ignition: Boolean,
      timestamp: Date
    }
  },
  { timestamps: true }
);

const Device = mongoose.models.Device || mongoose.model('Device', deviceSchema);
export default Device;
