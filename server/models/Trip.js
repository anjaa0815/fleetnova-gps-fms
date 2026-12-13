import mongoose from 'mongoose';

const tripSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      default: null,
      index: true
    },
    tripId: {
      type: String,
      required: true,
      trim: true
    },
    vehicle: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Vehicle',
      required: [true, 'Vehicle is required']
    },
    driver: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Driver',
      required: [true, 'Driver is required']
    },
    source: {
      type: String,
      required: [true, 'Source location is required'],
      trim: true
    },
    destination: {
      type: String,
      required: [true, 'Destination location is required'],
      trim: true
    },
    // where on the map (optional): picked on the map next to the written place name
    sourcePoint: { type: { lat: Number, lng: Number, _id: false }, default: null },
    destinationPoint: { type: { lat: Number, lng: Number, _id: false }, default: null },
    // Optional geofences that mark the places: leaving the source starts the trip, entering the destination
    // completes it (see server/gps/tripTracking.js). Without them the map points are used with the organization's radius.
    sourceGeofence: { type: mongoose.Schema.Types.ObjectId, ref: 'Geofence', default: null },
    destinationGeofence: { type: mongoose.Schema.Types.ObjectId, ref: 'Geofence', default: null },
    autoTrack: { type: Boolean, default: true }, // false = only people start / complete this trip
    sourceSeen: { type: Boolean, default: false }, // the vehicle was seen at the source: its next departure starts the trip
    autoStarted: { type: Boolean, default: false },
    autoCompleted: { type: Boolean, default: false },
    actualStartDate: { type: Date, default: null },
    startDate: {
      type: Date,
      required: true
    },
    expectedEndDate: {
      type: Date,
      required: true
    },
    actualEndDate: {
      type: Date
    },
    distance: {
      type: Number,
      required: [true, 'Distance in km is required'],
      min: 0
    },
    purpose: {
      type: String,
      default: 'Cargo Delivery'
    },
    // What is being hauled (coal, fuel, parcels, passengers...). Free text, picked from a list in the UI.
    cargoType: {
      type: String,
      default: '',
      maxlength: 60
    },
    fuelUsed: {
      type: Number,
      default: 0
    },
    tripExpense: {
      type: Number,
      default: 0
    },
    status: {
      type: String,
      enum: ['Scheduled', 'In Progress', 'Completed', 'Cancelled'],
      default: 'Scheduled'
    },
    notes: {
      type: String,
      default: ''
    },
    // Link for the consignee (/track/<token>): shows where the vehicle is while the trip runs, no sign-in.
    // The token is unguessable (256 bits); revoking or renewing it kills the old link at once.
    trackingToken: { type: String, default: undefined },
    consigneeName: { type: String, default: '', trim: true, maxlength: 80 },
    consigneePhone: { type: String, default: '', trim: true, maxlength: 30 },
    consigneeEmail: { type: String, default: '', trim: true, maxlength: 200 },
    // Weighbridge records in kg: { empty, loaded, unloaded }, each { weightKg, at, place, ticketNo, by } (see server/utils/weighing.js)
    weighings: { type: mongoose.Schema.Types.Mixed, default: null }
  },
  {
    timestamps: true
  }
);

// Identifiers are unique per organization, not globally
tripSchema.index({ orgId: 1, tripId: 1 }, { unique: true });
tripSchema.index({ trackingToken: 1 }, { unique: true, partialFilterExpression: { trackingToken: { $type: 'string' } } });

const Trip = mongoose.models.Trip || mongoose.model('Trip', tripSchema);
export default Trip;
