const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const Vehicle = require('../models/Vehicle');
const ServiceRecord = require('../models/ServiceRecord');
const Reminder = require('../models/Reminder');
const { protect, adminOnly } = require('../middleware/auth');

const router = express.Router();

// Require valid JWT login for all routes below
router.use(protect);

// Helper: Validate MongoDB ObjectId
function validateObjectId(id, label = 'ID') {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    const err = new Error(`Invalid ${label}`);
    err.status = 400;
    throw err;
  }
}

// Helper: Ensures regular users only access their own vehicles, while Admin accesses all
async function checkVehicleOwnership(vehicleId, user) {
  validateObjectId(vehicleId, 'vehicle ID');

  const vehicle = await Vehicle.findById(vehicleId);
  if (!vehicle) {
    const err = new Error('Vehicle not found');
    err.status = 404;
    throw err;
  }
  if (user.role !== 'admin' && vehicle.ownerId.toString() !== user.id) {
    const err = new Error('Access denied: You can only manage your own records');
    err.status = 403;
    throw err;
  }
  return vehicle;
}

// ==================== VEHICLES ====================

// Create Vehicle (Owner creates for self; Admin can optionally assign ownerId)
router.post('/vehicles', async (req, res) => {
  try {
    const ownerId =
      req.user.role === 'admin' && req.body.ownerId ? req.body.ownerId : req.user.id;
    validateObjectId(ownerId, 'owner ID');

    const vehicle = await Vehicle.create({ ...req.body, ownerId });
    res.status(201).json(vehicle);
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// Get Vehicles (User sees only theirs; Admin sees ALL with owner details)
router.get('/vehicles', async (req, res) => {
  try {
    const filter = req.user.role === 'admin' ? {} : { ownerId: req.user.id };
    const vehicles = await Vehicle.find(filter)
      .populate('ownerId', 'name email role')
      .sort({ _id: -1 });
    res.json(vehicles);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get Single Vehicle by ID
router.get('/vehicles/:id', async (req, res) => {
  try {
    const vehicle = await checkVehicleOwnership(req.params.id, req.user);
    await vehicle.populate('ownerId', 'name email role');
    res.json(vehicle);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Edit Vehicle (Owner edits own; Admin edits any)
router.put('/vehicles/:id', async (req, res) => {
  try {
    await checkVehicleOwnership(req.params.id, req.user);

    if (req.user.role !== 'admin') {
      delete req.body.ownerId;
    }

    const updated = await Vehicle.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
      runValidators: true
    });
    res.json(updated);
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// Delete Vehicle + Cascade Delete its Services & Reminders
router.delete('/vehicles/:id', async (req, res) => {
  try {
    await checkVehicleOwnership(req.params.id, req.user);

    await Vehicle.findByIdAndDelete(req.params.id);
    await ServiceRecord.deleteMany({ vehicleId: req.params.id });
    await Reminder.deleteMany({ vehicleId: req.params.id });

    res.json({ message: 'Vehicle and all associated records deleted' });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// ==================== SERVICE RECORDS ====================

// Add Service Record + Auto-Sync Odometer
router.post('/services', async (req, res) => {
  try {
    await checkVehicleOwnership(req.body.vehicleId, req.user);

    const record = await ServiceRecord.create(req.body);
    const updatedVehicle = await Vehicle.findByIdAndUpdate(
      req.body.vehicleId,
      { $max: { currentOdometer: Number(req.body.odometerAtService) || 0 } },
      { new: true }
    );

    res.status(201).json({ record, currentOdometer: updatedVehicle.currentOdometer });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// Get Service History for a Vehicle
router.get('/services/:vehicleId', async (req, res) => {
  try {
    await checkVehicleOwnership(req.params.vehicleId, req.user);

    const records = await ServiceRecord.find({ vehicleId: req.params.vehicleId }).sort({
      serviceDate: -1
    });
    res.json(records);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Edit Service Record (Owner edits own; Admin edits any)
router.put('/services/:id', async (req, res) => {
  try {
    validateObjectId(req.params.id, 'service record ID');
    const existing = await ServiceRecord.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Service record not found' });

    await checkVehicleOwnership(existing.vehicleId, req.user);

    const updated = await ServiceRecord.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
      runValidators: true
    });

    if (req.body.odometerAtService !== undefined) {
      await Vehicle.findByIdAndUpdate(existing.vehicleId, {
        $max: { currentOdometer: Number(req.body.odometerAtService) }
      });
    }

    res.json(updated);
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// Delete Service Record (Owner deletes own; Admin deletes any)
router.delete('/services/:id', async (req, res) => {
  try {
    validateObjectId(req.params.id, 'service record ID');
    const existing = await ServiceRecord.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Service record not found' });

    await checkVehicleOwnership(existing.vehicleId, req.user);

    await ServiceRecord.findByIdAndDelete(req.params.id);
    res.json({ message: 'Service record deleted' });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// ==================== REMINDERS ====================

// Create Reminder
router.post('/reminders', async (req, res) => {
  try {
    await checkVehicleOwnership(req.body.vehicleId, req.user);

    const reminder = await Reminder.create(req.body);
    res.status(201).json(reminder);
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// Get & Evaluate Dual-Trigger Reminders
router.get('/reminders/:vehicleId', async (req, res) => {
  try {
    const vehicle = await checkVehicleOwnership(req.params.vehicleId, req.user);

    await Reminder.updateMany(
      {
        vehicleId: vehicle._id,
        status: 'pending',
        $or: [
          { dueDate: { $exists: true, $ne: null, $lte: new Date() } },
          { dueMileage: { $exists: true, $ne: null, $lte: vehicle.currentOdometer } }
        ]
      },
      { $set: { status: 'overdue' } }
    );

    const reminders = await Reminder.find({ vehicleId: vehicle._id }).sort({
      status: -1,
      dueDate: 1
    });
    res.json(reminders);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Edit Reminder (Owner edits own; Admin edits any)
router.put('/reminders/:id', async (req, res) => {
  try {
    validateObjectId(req.params.id, 'reminder ID');
    const existing = await Reminder.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Reminder not found' });

    await checkVehicleOwnership(existing.vehicleId, req.user);

    const updated = await Reminder.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
      runValidators: true
    });
    res.json(updated);
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// Mark Reminder Completed
router.patch('/reminders/:id/complete', async (req, res) => {
  try {
    validateObjectId(req.params.id, 'reminder ID');
    const existing = await Reminder.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Reminder not found' });

    await checkVehicleOwnership(existing.vehicleId, req.user);

    const reminder = await Reminder.findByIdAndUpdate(
      req.params.id,
      { status: 'completed' },
      { new: true }
    );
    res.json(reminder);
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// Delete Reminder (Owner deletes own; Admin deletes any)
router.delete('/reminders/:id', async (req, res) => {
  try {
    validateObjectId(req.params.id, 'reminder ID');
    const existing = await Reminder.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Reminder not found' });

    await checkVehicleOwnership(existing.vehicleId, req.user);

    await Reminder.findByIdAndDelete(req.params.id);
    res.json({ message: 'Reminder deleted' });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// ==================== EXPENSE ANALYTICS ====================

router.get('/expenses/:vehicleId', async (req, res) => {
  try {
    await checkVehicleOwnership(req.params.vehicleId, req.user);

    const vehicleObjectId = new mongoose.Types.ObjectId(req.params.vehicleId);
    const byCategory = await ServiceRecord.aggregate([
      { $match: { vehicleId: vehicleObjectId } },
      { $group: { _id: '$serviceType', totalSpent: { $sum: '$cost' }, count: { $sum: 1 } } },
      { $sort: { totalSpent: -1 } }
    ]);

    const totalExpense = byCategory.reduce((sum, item) => sum + item.totalSpent, 0);
    res.json({ totalExpense, byCategory });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// ==================== ADMIN ONLY: USER MANAGEMENT ====================

// View all registered users
router.get('/users', adminOnly, async (req, res) => {
  try {
    const users = await User.find().select('-passwordHash').sort({ createdAt: -1 });
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Edit any user (name, email, or role)
router.put('/users/:id', adminOnly, async (req, res) => {
  try {
    validateObjectId(req.params.id, 'user ID');
    const updateFields = {};
    if (req.body.name) updateFields.name = req.body.name.trim();
    if (req.body.email) updateFields.email = req.body.email.trim().toLowerCase();
    if (req.body.role && ['owner', 'admin'].includes(req.body.role)) {
      updateFields.role = req.body.role;
    }

    const updatedUser = await User.findByIdAndUpdate(
      req.params.id,
      updateFields,
      { new: true, runValidators: true }
    ).select('-passwordHash');

    if (!updatedUser) return res.status(404).json({ error: 'User not found' });
    res.json(updatedUser);
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// Delete any user + all their vehicles, service records, and reminders
router.delete('/users/:id', adminOnly, async (req, res) => {
  try {
    validateObjectId(req.params.id, 'user ID');

    if (req.params.id === req.user.id) {
      return res.status(400).json({ error: 'Admins cannot delete their own account' });
    }

    const userVehicles = await Vehicle.find({ ownerId: req.params.id });
    const vehicleIds = userVehicles.map((v) => v._id);

    await ServiceRecord.deleteMany({ vehicleId: { $in: vehicleIds } });
    await Reminder.deleteMany({ vehicleId: { $in: vehicleIds } });
    await Vehicle.deleteMany({ ownerId: req.params.id });
    await User.findByIdAndDelete(req.params.id);

    res.json({ message: 'User and all associated data deleted' });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

module.exports = router;