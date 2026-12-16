const mongoose = require('mongoose');

const serviceRecordSchema = new mongoose.Schema({
  vehicleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Vehicle', required: true },
  serviceType: { type: String, required: true, trim: true },
  serviceDate: { type: Date, default: Date.now },
  odometerAtService: { type: Number, required: true, min: 0 },
  cost: { type: Number, required: true, min: 0 },
  garageName: { type: String, trim: true },
  notes: { type: String, trim: true }
}, { timestamps: true });

module.exports = mongoose.model('ServiceRecord', serviceRecordSchema);