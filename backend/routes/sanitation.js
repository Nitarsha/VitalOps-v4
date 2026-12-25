const express = require('express');
const { load, save, log } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(auth);
const clean = (v, m) => String(v || '').trim().slice(0, m);
const stamp = () => new Date().toLocaleString();

// What must be done each time an area is cleaned — all items required.
const AREA_CHECKS = {
  WASHROOM: ['Disinfect toilet, sink and fixtures', 'Mop and disinfect floor', 'Restock soap, tissue and sanitiser', 'Empty waste bins'],
  CORRIDOR: ['Mop and disinfect floor', 'Wipe handrails and door handles', 'Empty waste bins'],
  OR: ['Disinfect surfaces and equipment', 'Mop and disinfect floor', 'Remove waste and sharps containers', 'Restock supplies'],
};

function areaState(a) {
  const due = a.lastCleanedAt + a.intervalHours * 3600000;
  const overdue = a.lastCleanedAt + a.intervalHours * 1.5 * 3600000;
  const now = Date.now();
  return now >= overdue ? 'OVERDUE' : now >= due ? 'DUE' : 'CLEAN';
}
const withState = (a) => ({ ...a, state: areaState(a), checklist: AREA_CHECKS[a.type] || AREA_CHECKS.WASHROOM });

// ---------- areas (washrooms, corridors, OR)
router.get('/areas', requireRole('admin', 'staff', 'nurse', 'doctor'), (req, res) => {
  res.json(load().cleaningAreas.map(withState));
});

router.post('/areas/:id/clean', requireRole('staff'), (req, res) => {
  const db = load();
  const a = db.cleaningAreas.find((x) => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: 'Not found' });
  const need = (AREA_CHECKS[a.type] || AREA_CHECKS.WASHROOM).length;
  const checks = Array.isArray(req.body.checks) ? req.body.checks : [];
  if (checks.length !== need || !checks.every((c) => c === true))
    return res.status(400).json({ error: 'Every checklist item must be completed before logging the clean' });
  a.lastCleanedAt = Date.now();
  a.lastCleanedBy = req.user.name;
  db.areaLog.unshift({ id: 'AL-' + Date.now(), areaId: a.id, name: a.name, by: req.user.name, at: Date.now() });
  db.areaLog = db.areaLog.slice(0, 500);
  log(db, `${req.user.name} cleaned ${a.name}`);
  save(db);
  res.json(withState(a));
});

// Admin tunes how often an area needs cleaning.
router.patch('/areas/:id/interval', requireRole('admin'), (req, res) => {
  const db = load();
  const a = db.cleaningAreas.find((x) => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: 'Not found' });
  const h = Number(req.body.hours);
  if (!(h >= 0.05 && h <= 48)) return res.status(400).json({ error: 'Interval must be between 0.05 and 48 hours' });
  a.intervalHours = h;
  log(db, `${req.user.name} set ${a.name} cleaning interval to ${h} h`);
  save(db);
  res.json(withState(a));
});

// ---------- cleaning tasks (spills, inspections, special requests)
router.get('/tasks', requireRole('admin', 'staff', 'nurse', 'doctor'), (req, res) => res.json(load().sanitationTasks.slice(0, 200)));

router.get('/crew', requireRole('admin'), (req, res) => {
  const db = load();
  res.json(db.staffUsers.filter((s) => s.role === 'staff').map((s) => ({ id: s.id, name: s.name, dept: s.dept })));
});

router.post('/tasks', requireRole('admin', 'nurse', 'doctor'), (req, res) => {
  const db = load();
  const target = clean(req.body.target, 100);
  if (!target) return res.status(400).json({ error: 'Say where the cleaning is needed' });
  const t = {
    id: 'CT-' + Date.now(), target, note: clean(req.body.note, 200),
    priority: req.body.priority === 'URGENT' ? 'URGENT' : 'ROUTINE',
    status: 'OPEN', createdBy: req.user.name, createdByRole: req.user.role, createdAt: Date.now(),
    assignedToId: null, assignedTo: null, completedAt: null, completionNote: '',
  };
  if (req.user.role === 'admin' && req.body.assignedToId) {
    const s = db.staffUsers.find((x) => x.id === req.body.assignedToId && x.role === 'staff');
    if (!s) return res.status(400).json({ error: 'That staff member does not exist' });
    t.assignedToId = s.id; t.assignedTo = s.name; t.status = 'ASSIGNED';
  }
  db.sanitationTasks.unshift(t);
  log(db, `${req.user.name} created a ${t.priority.toLowerCase()} cleaning task: ${t.target}${t.assignedTo ? ' → ' + t.assignedTo : ''}`);
  save(db);
  res.json(t);
});

router.patch('/tasks/:id/claim', requireRole('staff'), (req, res) => {
  const db = load();
  const t = db.sanitationTasks.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  if (t.status !== 'OPEN') return res.status(400).json({ error: t.status === 'ASSIGNED' ? 'Already assigned to someone' : `Task is ${t.status.toLowerCase()}` });
  t.status = 'ASSIGNED'; t.assignedToId = req.user.profileId; t.assignedTo = req.user.name;
  log(db, `${req.user.name} took cleaning task ${t.id}`);
  save(db);
  res.json(t);
});

router.patch('/tasks/:id/complete', requireRole('staff'), (req, res) => {
  const db = load();
  const t = db.sanitationTasks.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  if (t.status !== 'ASSIGNED') return res.status(400).json({ error: 'Task must be assigned first' });
  if (t.assignedToId !== req.user.profileId) return res.status(403).json({ error: 'Assigned to another staff member' });
  t.status = 'DONE'; t.completedAt = Date.now(); t.completionNote = clean(req.body.note, 200);
  log(db, `${req.user.name} completed cleaning task ${t.id} (${t.target})`);
  save(db);
  res.json(t);
});

router.patch('/tasks/:id/reassign', requireRole('admin'), (req, res) => {
  const db = load();
  const t = db.sanitationTasks.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  if (!['OPEN', 'ASSIGNED'].includes(t.status)) return res.status(400).json({ error: `Task is already ${t.status.toLowerCase()}` });
  const s = db.staffUsers.find((x) => x.id === req.body.staffId && x.role === 'staff');
  if (!s) return res.status(400).json({ error: 'Choose a staff member' });
  t.assignedToId = s.id; t.assignedTo = s.name; t.status = 'ASSIGNED';
  log(db, `${req.user.name} assigned cleaning task ${t.id} to ${s.name}`);
  save(db);
  res.json(t);
});

router.patch('/tasks/:id/cancel', requireRole('admin'), (req, res) => {
  const db = load();
  const t = db.sanitationTasks.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  if (!['OPEN', 'ASSIGNED'].includes(t.status)) return res.status(400).json({ error: `Task is already ${t.status.toLowerCase()}` });
  const reason = clean(req.body.reason, 150);
  if (!reason) return res.status(400).json({ error: 'A reason is required' });
  t.status = 'CANCELLED'; t.completionNote = reason;
  log(db, `${req.user.name} cancelled cleaning task ${t.id}: ${reason}`);
  save(db);
  res.json(t);
});

// ---------- admin overview: where attention is needed right now
router.get('/overview', requireRole('admin'), (req, res) => {
  const db = load();
  const rooms = { PENDING: 0, ASSIGNED: 0, IN_PROGRESS: 0, QC_REVIEW: 0, READY: 0, OCCUPIED: 0 };
  db.rooms.forEach((r) => { rooms[r.status] = (rooms[r.status] || 0) + 1; });
  const states = db.cleaningAreas.map(areaState);
  const open = db.sanitationTasks.filter((t) => ['OPEN', 'ASSIGNED'].includes(t.status));
  const crew = db.staffUsers.filter((s) => s.role === 'staff').map((s) => ({
    id: s.id, name: s.name,
    roomsActive: db.rooms.filter((r) => r.assignedStaffId === s.id).length,
    tasksOpen: open.filter((t) => t.assignedToId === s.id).length,
  }));
  res.json({
    rooms,
    areas: { overdue: states.filter((s) => s === 'OVERDUE').length, due: states.filter((s) => s === 'DUE').length, total: states.length },
    tasks: { open: open.length, urgent: open.filter((t) => t.priority === 'URGENT').length, unassigned: open.filter((t) => !t.assignedToId).length },
    crew,
  });
});

module.exports = router;
