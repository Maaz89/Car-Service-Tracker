const mongoose = require('mongoose');

const reminderSchema = new mongoose.Schema({
  vehicleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Vehicle', required: true },
  title: { type: String, required: true, trim: true },
  dueDate: { type: Date },
  dueMileage: { type: Number, min: 0 },
  status: { type: String, enum: ['pending', 'overdue', 'completed'], default: 'pending' }
}, { timestamps: true });

module.exports = mongoose.model('Reminder', reminderSchema);