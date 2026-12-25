const express = require('express');
const { load, save, log } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(auth);
const clean = (v, m) => String(v || '').trim().slice(0, m);
const stamp = () => new Date().toLocaleString();

// ================= AMBULANCE =================
const FLOW = ['DISPATCHED', 'ON_SCENE', 'TRANSPORTING', 'COMPLETED'];
const ETA = { EMERGENCY: 8, URGENT: 15, ROUTINE: 30 };
const RANK = { EMERGENCY: 0, URGENT: 1, ROUTINE: 2 };

function pickAmbulance(db, trip) {
  const free = db.ambulances.filter((a) => a.status === 'AVAILABLE');
  if (!free.length) return null;
  // Emergencies get advanced life support first; routine trips keep ALS units free.
  const want = trip.priority === 'EMERGENCY' ? 'ALS' : 'BLS';
  return free.find((a) => a.type === want) || free[0];
}

// Assigns waiting trips (emergencies first, then oldest) whenever a unit frees up.
function assignQueued(db) {
  const queued = db.ambulanceTrips
    .filter((t) => t.status === 'REQUESTED' && !t.ambulanceId)
    .sort((a, b) => RANK[a.priority] - RANK[b.priority] || a.createdAt - b.createdAt);
  for (const t of queued) {
    const amb = pickAmbulance(db, t);
    if (!amb) break;
    amb.status = 'DISPATCHED';
    amb.currentTripId = t.id;
    t.ambulanceId = amb.id;
    t.status = 'DISPATCHED';
    t.etaMin = ETA[t.priority];
    t.timeline.push({ time: stamp(), event: `${amb.id} (${amb.type}) dispatched — ETA ${t.etaMin} min` });
    log(db, `Ambulance ${amb.id} dispatched for ${t.priority} trip ${t.id}`);
  }
}

router.get('/ambulance/fleet', requireRole('admin', 'staff', 'nurse', 'doctor'), (req, res) => res.json(load().ambulances));
router.get('/ambulance/trips', requireRole('admin', 'staff', 'nurse', 'doctor'), (req, res) => res.json(load().ambulanceTrips.slice(0, 100)));

router.post('/ambulance/trips', requireRole('staff'), (req, res) => {
  const db = load();
  const { pickup, destination, patientName, priority, notes } = req.body;
  if (!clean(pickup, 100) || !clean(destination, 100)) return res.status(400).json({ error: 'Pickup and destination are required' });
  if (!clean(patientName, 80)) return res.status(400).json({ error: 'Patient name is required' });
  const pr = ['EMERGENCY', 'URGENT', 'ROUTINE'].includes(priority) ? priority : 'ROUTINE';
  const t = {
    id: 'TRIP-' + Date.now(), ambulanceId: null, pickup: clean(pickup, 100), destination: clean(destination, 100),
    patientName: clean(patientName, 80), priority: pr, notes: clean(notes, 200), status: 'REQUESTED', etaMin: null,
    requestedBy: req.user.name, createdAt: Date.now(), completedAt: null,
    timeline: [{ time: stamp(), event: `Booked by ${req.user.name} (${pr})` }],
  };
  db.ambulanceTrips.unshift(t);
  assignQueued(db);
  if (t.status === 'REQUESTED') t.timeline.push({ time: stamp(), event: 'No ambulance free — queued, will auto-dispatch' });
  log(db, `${req.user.name} booked an ambulance (${pr}) ${t.pickup} → ${t.destination}`);
  save(db);
  res.json(t);
});

router.patch('/ambulance/trips/:id/advance', requireRole('staff'), (req, res) => {
  const db = load();
  const t = db.ambulanceTrips.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  if (t.status === 'REQUESTED') return res.status(400).json({ error: 'No ambulance assigned yet — the trip is queued' });
  const i = FLOW.indexOf(t.status);
  if (i === -1 || i === FLOW.length - 1) return res.status(400).json({ error: `Trip is already ${t.status.toLowerCase()}` });
  t.status = FLOW[i + 1];
  t.timeline.push({ time: stamp(), event: `${t.status.replace('_', ' ')} (updated by ${req.user.name})` });
  const amb = db.ambulances.find((a) => a.id === t.ambulanceId);
  if (amb && t.status !== 'COMPLETED') amb.status = t.status;
  if (t.status === 'COMPLETED') {
    t.completedAt = Date.now();
    if (amb) { amb.status = 'AVAILABLE'; amb.currentTripId = null; }
    assignQueued(db);
  }
  log(db, `Trip ${t.id} → ${t.status} by ${req.user.name}`);
  save(db);
  res.json(t);
});

// Staff may cancel; admin may cancel only as an exception (logged as an override).
router.patch('/ambulance/trips/:id/cancel', requireRole('staff', 'admin'), (req, res) => {
  const db = load();
  const t = db.ambulanceTrips.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  if (['COMPLETED', 'CANCELLED'].includes(t.status)) return res.status(400).json({ error: `Trip is already ${t.status.toLowerCase()}` });
  const reason = clean(req.body.reason, 150);
  if (!reason) return res.status(400).json({ error: 'A reason is required to cancel' });
  const amb = db.ambulances.find((a) => a.id === t.ambulanceId);
  if (amb) { amb.status = 'AVAILABLE'; amb.currentTripId = null; }
  t.status = 'CANCELLED';
  t.timeline.push({ time: stamp(), event: `Cancelled by ${req.user.name}${req.user.role === 'admin' ? ' (admin override)' : ''}: ${reason}` });
  assignQueued(db);
  log(db, `Trip ${t.id} cancelled by ${req.user.name}${req.user.role === 'admin' ? ' (ADMIN OVERRIDE)' : ''}: ${reason}`);
  save(db);
  res.json(t);
});

router.patch('/ambulance/fleet/:id/maintenance', requireRole('staff', 'admin'), (req, res) => {
  const db = load();
  const a = db.ambulances.find((x) => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: 'Not found' });
  if (a.status === 'AVAILABLE') a.status = 'MAINTENANCE';
  else if (a.status === 'MAINTENANCE') a.status = 'AVAILABLE';
  else return res.status(400).json({ error: 'Ambulance is on a trip — finish or cancel it first' });
  if (a.status === 'AVAILABLE') assignQueued(db);
  log(db, `${a.id} set to ${a.status} by ${req.user.name}`);
  save(db);
  res.json(a);
});

// ================= INTERNAL PATIENT TRANSPORT =================
router.get('/transports', requireRole('admin', 'staff', 'nurse', 'doctor'), (req, res) => res.json(load().transports.slice(0, 150)));

router.post('/transports', requireRole('nurse', 'doctor'), (req, res) => {
  const db = load();
  const { patientName, from, to, mode, priority } = req.body;
  if (!clean(patientName, 80) || !clean(from, 80) || !clean(to, 80)) return res.status(400).json({ error: 'Patient, from and to are required' });
  const t = {
    id: 'TRN-' + Date.now(), patientName: clean(patientName, 80), from: clean(from, 80), to: clean(to, 80),
    mode: ['WHEELCHAIR', 'STRETCHER', 'ESCORT'].includes(mode) ? mode : 'WHEELCHAIR',
    priority: ['URGENT', 'ROUTINE'].includes(priority) ? priority : 'ROUTINE',
    status: 'OPEN', requestedBy: req.user.name, assignedTo: null, assignedToId: null, createdAt: Date.now(), completedAt: null,
  };
  db.transports.unshift(t);
  log(db, `${req.user.name} requested ${t.mode.toLowerCase()} transport: ${t.from} → ${t.to}`);
  save(db);
  res.json(t);
});

router.patch('/transports/:id/claim', requireRole('staff'), (req, res) => {
  const db = load();
  const t = db.transports.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  if (t.status !== 'OPEN') return res.status(400).json({ error: 'Already taken' });
  t.status = 'ASSIGNED'; t.assignedTo = req.user.name; t.assignedToId = req.user.profileId;
  log(db, `${req.user.name} took transport ${t.id}`);
  save(db);
  res.json(t);
});

router.patch('/transports/:id/complete', requireRole('staff'), (req, res) => {
  const db = load();
  const t = db.transports.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  if (t.status !== 'ASSIGNED') return res.status(400).json({ error: 'Claim the task first' });
  if (t.assignedToId !== req.user.profileId) return res.status(403).json({ error: 'Assigned to another staff member' });
  t.status = 'DONE'; t.completedAt = Date.now();
  log(db, `Transport ${t.id} completed by ${req.user.name}`);
  save(db);
  res.json(t);
});

// ================= EQUIPMENT TRACKER =================
// Who may make which move. Clinical staff can only start/stop using a device;
// cleaning and maintenance stay with staff, so a used device is never reissued uncleaned.
const MOVES = {
  AVAILABLE: { IN_USE: ['nurse', 'doctor', 'staff'], MAINTENANCE: ['staff'] },
  IN_USE: { NEEDS_CLEANING: ['nurse', 'doctor', 'staff'] },
  NEEDS_CLEANING: { AVAILABLE: ['staff'], MAINTENANCE: ['staff'] },
  MAINTENANCE: { NEEDS_CLEANING: ['staff'] },
};

router.get('/equipment', requireRole('admin', 'staff', 'nurse', 'doctor'), (req, res) => res.json(load().equipment));

router.patch('/equipment/:id', requireRole('staff', 'nurse', 'doctor'), (req, res) => {
  const db = load();
  const e = db.equipment.find((x) => x.id === req.params.id);
  if (!e) return res.status(404).json({ error: 'Not found' });
  const next = req.body.status;
  const allowed = (MOVES[e.status] || {})[next];
  if (!allowed) return res.status(400).json({ error: `Cannot move from ${e.status} to ${next}` });
  if (!allowed.includes(req.user.role)) return res.status(403).json({ error: 'Your role cannot make this change' });
  e.status = next;
  if (req.body.location) e.location = clean(req.body.location, 60);
  if (next === 'AVAILABLE') { e.cleanedAt = Date.now(); e.cleanedBy = req.user.name; }
  log(db, `${e.name} (${e.id}) → ${next} by ${req.user.name}`);
  save(db);
  res.json(e);
});

module.exports = router;
