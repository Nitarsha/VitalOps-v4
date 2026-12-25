const express = require('express');
const { load, save, log } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(auth);
const clean = (v, m) => String(v || '').trim().slice(0, m);

// ---------- Medication administration (nurse gives what the doctor prescribed)
router.get('/meds', requireRole('admin', 'doctor', 'nurse', 'patient'), (req, res) => {
  const db = load();
  let list = db.medLog || [];
  if (req.user.role === 'patient') list = list.filter((x) => x.patientId === req.user.profileId);
  else if (req.user.role === 'doctor') list = list.filter((x) => x.doctorId === req.user.profileId);
  res.json(list.slice(0, 300));
});

router.post('/meds', requireRole('nurse'), (req, res) => {
  const db = load();
  const { rxId, drug, status, note } = req.body;
  const rx = (db.prescriptions || []).find((x) => x.id === rxId && x.status === 'ACTIVE');
  if (!rx) return res.status(404).json({ error: 'Active prescription not found' });
  const item = rx.items.find((i) => i.drug === drug);
  if (!item) return res.status(400).json({ error: 'That medicine is not on this prescription' });
  if (!['GIVEN', 'MISSED', 'HELD'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
  if (status !== 'GIVEN' && !clean(note, 200)) return res.status(400).json({ error: 'A reason is required when a dose is missed or held' });
  const p = db.patients.find((x) => x.id === rx.patientId);
  if (!p || p.dischargedAt) return res.status(400).json({ error: 'Patient is not currently admitted' });

  // Safety check: block a second "given" entry for the same medicine within 30 minutes.
  if (status === 'GIVEN') {
    const recent = (db.medLog || []).find(
      (m) => m.patientId === p.id && m.drug === item.drug && m.status === 'GIVEN' && Date.now() - m.at < 30 * 60 * 1000
    );
    if (recent) return res.status(400).json({ error: `${item.drug} was already given ${Math.round((Date.now() - recent.at) / 60000)} min ago — possible double dose` });
  }

  const rec = {
    id: 'MED-' + Date.now(),
    rxId, patientId: p.id, patientName: p.name, doctorId: rx.doctorId,
    drug: item.drug, dose: item.dose, frequency: item.frequency,
    status, note: clean(note, 200), by: req.user.name, at: Date.now(),
  };
  db.medLog = db.medLog || [];
  db.medLog.unshift(rec);
  db.medLog = db.medLog.slice(0, 1000);
  p.timeline.unshift({ time: new Date().toLocaleString(), event: `${item.drug} ${item.dose} ${status.toLowerCase()} by nurse ${req.user.name}` });
  log(db, `${req.user.name} marked ${item.drug} as ${status} for ${p.name}${status !== 'GIVEN' ? ' — ' + rec.note : ''}`);
  save(db);
  res.json(rec);
});

// ---------- Patient call bell
const REASONS = ['NEED_HELP', 'PAIN', 'WASHROOM', 'MEDICATION', 'OTHER'];

router.get('/calls', requireRole('admin', 'nurse', 'patient'), (req, res) => {
  const db = load();
  let list = db.calls || [];
  if (req.user.role === 'patient') list = list.filter((c) => c.patientId === req.user.profileId);
  res.json(list.slice(0, 200));
});

router.post('/calls', requireRole('patient'), (req, res) => {
  const db = load();
  const p = db.patients.find((x) => x.id === req.user.profileId);
  if (!p || p.dischargedAt) return res.status(400).json({ error: 'No active admission' });
  if ((db.calls || []).some((c) => c.patientId === p.id && c.status !== 'RESOLVED'))
    return res.status(400).json({ error: 'You already have an open request — a nurse has been notified' });
  const reason = REASONS.includes(req.body.reason) ? req.body.reason : 'OTHER';
  const call = {
    id: 'CALL-' + Date.now(), patientId: p.id, patientName: p.name, bedId: p.bedId,
    reason, message: clean(req.body.message, 200), status: 'OPEN',
    createdAt: Date.now(), ackBy: null, ackAt: null, resolvedAt: null,
  };
  db.calls = db.calls || [];
  db.calls.unshift(call);
  log(db, `Call bell from ${p.name} (${p.bedId || 'no bed'}): ${reason}`);
  save(db);
  res.json(call);
});

router.patch('/calls/:id', requireRole('nurse'), (req, res) => {
  const db = load();
  const c = (db.calls || []).find((x) => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'Not found' });
  const status = req.body.status;
  if (!['ACKNOWLEDGED', 'RESOLVED'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
  if (c.status === 'RESOLVED') return res.status(400).json({ error: 'Already resolved' });
  if (status === 'ACKNOWLEDGED' && c.status !== 'OPEN') return res.status(400).json({ error: 'Already acknowledged' });
  c.status = status;
  if (status === 'ACKNOWLEDGED') { c.ackBy = req.user.name; c.ackAt = Date.now(); }
  else { c.resolvedAt = Date.now(); if (!c.ackBy) { c.ackBy = req.user.name; c.ackAt = Date.now(); } }
  log(db, `Call from ${c.patientName} ${status.toLowerCase()} by ${req.user.name}`);
  save(db);
  res.json(c);
});

module.exports = router;
