import mongoose from 'mongoose';

const vehicleSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      default: null,
      index: true
    },
    vehicleId: {
      type: String,
      required: true,
      trim: true
    },
    registrationNumber: {
      type: String,
      required: [true, 'Registration number is required'],
      uppercase: true,
      trim: true
    },
    vehicleType: {
      type: String,
      required: true,
      enum: ['Truck', 'Van', 'Bus', 'Sedan', 'SUV', 'Pickup']
    },
    brand: {
      type: String,
      required: true,
      trim: true
    },
    model: {
      type: String,
      required: true,
      trim: true
    },
    // year, tank size and document expiry are unknown for vehicles imported from a GPS platform
    manufacturingYear: {
      type: Number
    },
    fuelType: {
      type: String,
      required: true,
      enum: ['Petrol', 'Diesel', 'Electric', 'CNG', 'Hybrid']
    },
    fuelCapacity: {
      type: Number
    },
    currentMileage: {
      type: Number,
      default: 0
    },
    status: {
      type: String,
      enum: ['Available', 'On Trip', 'Maintenance', 'Inactive'],
      default: 'Available'
    },
    assignedDriver: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Driver',
      default: null
    },
    purchaseDate: {
      type: Date
    },
    insuranceExpiry: {
      type: Date
    },
    registrationExpiry: {
      type: Date
    },
    lastServiceDate: {
      type: Date
    },
    nextServiceDate: {
      type: Date
    },
    notes: {
      type: String,
      default: ''
    }
  },
  {
    timestamps: true
  }
);

// Identifiers are unique per organization, not globally
vehicleSchema.index({ orgId: 1, vehicleId: 1 }, { unique: true });
vehicleSchema.index({ orgId: 1, registrationNumber: 1 }, { unique: true });

const Vehicle = mongoose.models.Vehicle || mongoose.model('Vehicle', vehicleSchema);
export default Vehicle;
