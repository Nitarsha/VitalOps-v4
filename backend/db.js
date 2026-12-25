// Lightweight embedded JSON database.
// Chosen deliberately for a hackathon build: zero native compilation,
// zero external database server to install, works everywhere Node runs.
// Swap-ready: every read/write goes through load()/save() below, so this
// can be replaced with MongoDB/Postgres later without touching route logic.

const fs = require('fs');
const path = require('path');
const DB_PATH = path.join(__dirname, 'db.json');

// Sanitation checklist templates. STANDARD covers a routine bed turnover;
// DEEP is used whenever the discharged patient required isolation
// precautions (or staff/clinical escalation flags the room afterward) and
// adds terminal-disinfection steps a normal turnover doesn't need.
const CHECKLISTS = {
  STANDARD: [
    'Strip and replace all bedding',
    'Disinfect bed rails, surfaces & bedside table',
    'Clean and disinfect the attached washroom',
    'Mop and disinfect floor',
    'Restock room supplies (gloves, linens, wipes)',
  ],
  DEEP: [
    'Don full PPE for isolation cleaning',
    'Bag and remove contaminated linens & waste',
    'Terminal disinfection of all high-touch surfaces',
    'Disinfect and decontaminate medical equipment',
    'Deep-clean and disinfect the attached washroom',
    'Run UV-C or fogging disinfection cycle',
    'Air out room and remove isolation signage',
    'Restock room supplies & restock PPE station',
  ],
};

function buildChecklist(type) {
  return (CHECKLISTS[type] || CHECKLISTS.STANDARD).map((label, i) => ({
    id: 'C' + (i + 1),
    label,
    done: false,
    doneBy: null,
    doneAt: null,
  }));
}

function seedAmbulances() {
  return [
    { id: 'AMB-01', type: 'ALS', plate: 'TN-37-A-1101', driver: 'Unit crew A', status: 'AVAILABLE', currentTripId: null },
    { id: 'AMB-02', type: 'BLS', plate: 'TN-37-A-1102', driver: 'Unit crew B', status: 'AVAILABLE', currentTripId: null },
    { id: 'AMB-03', type: 'BLS', plate: 'TN-37-A-1103', driver: 'Unit crew C', status: 'AVAILABLE', currentTripId: null },
    { id: 'AMB-04', type: 'ALS', plate: 'TN-37-A-1104', driver: 'Unit crew D', status: 'AVAILABLE', currentTripId: null },
  ];
}

function seedEquipment() {
  const items = [
    ['Ventilator', 'ICU store'], ['Ventilator', 'ICU store'], ['Defibrillator', 'Emergency'],
    ['Infusion pump', 'General store'], ['Infusion pump', 'General store'], ['ECG machine', 'Cardiology'],
    ['Wheelchair', 'Main lobby'], ['Wheelchair', 'Main lobby'], ['Stretcher', 'Emergency'], ['Portable X-ray', 'Surgery'],
  ];
  return items.map(([name, location], i) => ({
    id: 'EQ-' + String(i + 1).padStart(2, '0'), name, location, status: 'AVAILABLE', cleanedAt: Date.now(), cleanedBy: 'Initial stock',
  }));
}

function seedAreas() {
  const rows = [
    ['ICU washroom', 'ICU', 'WASHROOM', 4], ['General ward washroom (M)', 'General', 'WASHROOM', 4],
    ['General ward washroom (F)', 'General', 'WASHROOM', 4], ['Cardiology washroom', 'Cardiology', 'WASHROOM', 4],
    ['Emergency washroom', 'Emergency', 'WASHROOM', 3], ['Surgery washroom', 'Surgery', 'WASHROOM', 4],
    ['Main lobby washroom', 'Lobby', 'WASHROOM', 3], ['ICU corridor', 'ICU', 'CORRIDOR', 6], ['Operating room 1', 'Surgery', 'OR', 8],
  ];
  return rows.map(([name, ward, type, intervalHours], i) => ({
    id: 'AR-' + String(i + 1).padStart(2, '0'), name, ward, type, intervalHours, lastCleanedAt: Date.now(), lastCleanedBy: 'Initial setup',
  }));
}

function seed() {
  const wards = [
    ['ICU', 6],
    ['General', 8],
    ['Cardiology', 4],
    ['Emergency', 3],
    ['Surgery', 3],
  ];
  const beds = [];
  const rooms = [];
  wards.forEach(([ward, count]) => {
    for (let i = 1; i <= count; i++) {
      const id = ward.slice(0, 3).toUpperCase() + '-' + String(i).padStart(2, '0');
      beds.push({ id, ward, status: 'available', patientId: null });
      rooms.push({
        id,
        ward,
        status: 'READY',
        cycleType: null,
        checklist: [],
        assignedStaffId: null,
        assignedStaffName: null,
        startedAt: null,
        lastPatientId: null,
        updatedAt: Date.now(),
        history: [],
      });
    }
  });

  const inventorySeed = [
    ['Ceftriaxone 1g', 240, 58, 5, 'HIGH'],
    ['Propofol 20ml', 410, 36, 4, 'HIGH'],
    ['Surgical Gloves (L)', 1860, 320, 3, 'MEDIUM'],
    ['N95 Respirator', 940, 180, 6, 'HIGH'],
    ['Paracetamol IV', 1120, 210, 2, 'LOW'],
    ['Cardiac Surgical Set', 14, 3, 9, 'HIGH'],
    ['Normal Saline 500ml', 2400, 390, 2, 'MEDIUM'],
    ['Adrenaline 1mg', 180, 22, 5, 'HIGH'],
    ['Insulin (Rapid)', 300, 40, 4, 'HIGH'],
    ['Amoxicillin 500mg', 860, 120, 3, 'MEDIUM'],
    ['Surgical Masks', 3000, 410, 2, 'LOW'],
    ['IV Cannula 18G', 1500, 260, 3, 'MEDIUM'],
    ['Morphine 10mg', 95, 14, 7, 'HIGH'],
    ['Blood Bag O-neg', 60, 9, 10, 'HIGH'],
    ['Wound Dressing Kit', 540, 70, 4, 'MEDIUM'],
  ];
  const inventory = inventorySeed.map(([name, stock, dailyUsage, leadTimeDays, criticality], i) => ({
    id: 'INV-' + (i + 1),
    name,
    stock,
    dailyUsage,
    leadTimeDays,
    criticality,
  }));

  return {
    users: [],
    patients: [],
    doctors: [],
    staffUsers: [],
    beds,
    rooms,
    inventory,
    requests: [],
    appointments: [],
    orSchedule: [],
    nursingTasks: [],
    shiftNotes: [],
    maintenanceRequests: [],
    sanitationLog: [],
    reports: [],
    prescriptions: [],
    reportCounter: 0,
    medLog: [],
    calls: [],
    transports: [],
    ambulanceTrips: [],
    ambulances: seedAmbulances(),
    equipment: seedEquipment(),
    cleaningAreas: seedAreas(),
    sanitationTasks: [],
    areaLog: [],
    diets: [],
    chain: [],
    chainBase: { index: -1, hash: 'GENESIS' },
    anchors: [],
    auditLog: [],
    hospitalState: {
      icuPressure: 62,
      staffPressure: 58,
      orPressure: 50,
      invPressure: 44,
      emergencyPatients: 0,
      criticalPatients: 0,
    },
  };
}

// Backfills fields added after this project's first release, so an existing
// db.json from an earlier version upgrades in place instead of breaking.
function migrate(db) {
  let changed = false;
  if (!db.appointments) { db.appointments = []; changed = true; }
  if (!db.orSchedule) { db.orSchedule = []; changed = true; }
  if (!db.nursingTasks) { db.nursingTasks = []; changed = true; }
  if (!db.shiftNotes) { db.shiftNotes = []; changed = true; }
  if (!db.maintenanceRequests) { db.maintenanceRequests = []; changed = true; }
  if (!db.sanitationLog) { db.sanitationLog = []; changed = true; }
  if (!db.reports) { db.reports = []; changed = true; }
  if (!db.prescriptions) { db.prescriptions = []; changed = true; }
  if (db.reportCounter === undefined) { db.reportCounter = 0; changed = true; }
  ['medLog', 'calls', 'transports', 'ambulanceTrips'].forEach((k) => { if (!db[k]) { db[k] = []; changed = true; } });
  if (!db.ambulances) { db.ambulances = seedAmbulances(); changed = true; }
  if (!db.equipment) { db.equipment = seedEquipment(); changed = true; }
  if (!db.cleaningAreas) { db.cleaningAreas = seedAreas(); changed = true; }
  ['sanitationTasks', 'areaLog', 'diets', 'chain', 'anchors'].forEach((k) => { if (!db[k]) { db[k] = []; changed = true; } });
  if (!db.chainBase) { db.chainBase = { index: -1, hash: 'GENESIS' }; changed = true; }
  (db.rooms || []).forEach((r) => {
    if (r.status === 'ACTIVE') { r.status = 'IN_PROGRESS'; changed = true; }
    if (r.cycleType === undefined) { r.cycleType = null; changed = true; }
    if (r.checklist === undefined) { r.checklist = []; changed = true; }
    if (r.assignedStaffId === undefined) { r.assignedStaffId = null; changed = true; }
    if (r.assignedStaffName === undefined) { r.assignedStaffName = null; changed = true; }
    if (r.startedAt === undefined) { r.startedAt = null; changed = true; }
    if (r.history === undefined) { r.history = []; changed = true; }
  });
  (db.patients || []).forEach((p) => {
    if (p.isolationPrecaution === undefined) { p.isolationPrecaution = false; changed = true; }
  });
  return changed;
}

// ---------------------------------------------------------------------------
// Storage. The working copy lives in memory; every save is written through to
// PostgreSQL (when DATABASE_URL is set) or to db.json (local development).
// load() hands out a private copy, so a request that fails halfway never
// leaves half-applied changes behind.
// ---------------------------------------------------------------------------
const crypto = require('crypto');
let cache = null;
let pool = null;
let writing = false;
let dirty = false;

const sha256 = (x) => crypto.createHash('sha256').update(x).digest('hex');

async function flush() {
  if (writing) { dirty = true; return; }
  writing = true;
  try {
    do {
      dirty = false;
      await pool.query(
        'INSERT INTO vitalops_state (id, data, updated_at) VALUES (1, $1, $2) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at',
        [JSON.stringify(cache), new Date()]
      );
    } while (dirty);
  } catch (e) {
    console.error('PostgreSQL write failed:', e.message);
  }
  writing = false;
}

async function initDb(poolOverride) {
  if (poolOverride || process.env.DATABASE_URL) {
    if (poolOverride) pool = poolOverride;
    else {
      const { Pool } = require('pg');
      const local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
      pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 5 });
    }
    let r;
    try {
      r = await pool.query('SELECT data FROM vitalops_state WHERE id = 1');
    } catch (e) {
      // First run: the table does not exist yet.
      await pool.query('CREATE TABLE vitalops_state (id INT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL)');
      r = { rows: [] };
    }
    cache = r.rows.length ? r.rows[0].data : seed();
    migrate(cache);
    await flush();
    console.log('  Database: PostgreSQL (data persists across restarts)');
  } else {
    cache = fs.existsSync(DB_PATH) ? JSON.parse(fs.readFileSync(DB_PATH, 'utf-8')) : seed();
    migrate(cache);
    fs.writeFileSync(DB_PATH, JSON.stringify(cache, null, 2));
    console.log('  Database: local db.json file (set DATABASE_URL to use PostgreSQL)');
  }
}

function load() {
  if (!cache) throw new Error('Database not initialised');
  return JSON.parse(JSON.stringify(cache));
}

function save(db) {
  cache = db;
  if (pool) flush();
  else fs.writeFileSync(DB_PATH, JSON.stringify(cache, null, 2));
}

// ---------------------------------------------------------------------------
// Tamper-evident audit chain. Every action is sealed with a SHA-256 hash that
// includes the hash of the entry before it, exactly like a blockchain. Editing
// or deleting any past entry breaks every hash after it.
// ---------------------------------------------------------------------------
const entryHash = (e) => sha256([e.prev, e.index, e.id, e.time, e.message, JSON.stringify(e.meta || null)].join('|'));

function log(db, message, meta) {
  const id = 'A-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  const time = new Date().toLocaleString();
  db.auditLog.unshift({ id, time, message });
  db.auditLog = db.auditLog.slice(0, 300);
  db.chain = db.chain || [];
  db.chainBase = db.chainBase || { index: -1, hash: 'GENESIS' };
  const last = db.chain[db.chain.length - 1];
  const e = { index: last ? last.index + 1 : db.chainBase.index + 1, id, time, message, meta: meta || null, prev: last ? last.hash : db.chainBase.hash };
  e.hash = entryHash(e);
  db.chain.push(e);
  if (db.chain.length > 3000) {
    const dropped = db.chain.splice(0, db.chain.length - 3000);
    const lastDropped = dropped[dropped.length - 1];
    db.chainBase = { index: lastDropped.index, hash: lastDropped.hash };
  }
}

function verifyChain(db) {
  const base = db.chainBase || { index: -1, hash: 'GENESIS' };
  let prev = base.hash;
  let idx = base.index;
  const audit = new Map((db.auditLog || []).map((a) => [a.id, a]));
  for (const e of db.chain || []) {
    if (e.prev !== prev) return { ok: false, brokenAt: e.index, reason: 'Chain link broken — an earlier entry was altered or removed' };
    if (e.index !== idx + 1) return { ok: false, brokenAt: e.index, reason: 'Entry numbering gap — an entry was removed' };
    if (entryHash(e) !== e.hash) return { ok: false, brokenAt: e.index, reason: 'Entry contents were changed after they were sealed' };
    const a = audit.get(e.id);
    if (a && a.message !== e.message) return { ok: false, brokenAt: e.index, reason: 'Audit log text differs from the sealed record' };
    prev = e.hash;
    idx = e.index;
  }
  return { ok: true, length: (db.chain || []).length, lastHash: prev, lastIndex: idx };
}

// Fingerprint of an approved report — sealed into the chain at approval time.
function reportHash(r) {
  return sha256(JSON.stringify([r.number, r.patientId, r.doctorId, r.diagnosis, r.summary, r.doctorNotes, r.prescriptions, r.approvedAt]));
}

module.exports = { initDb, load, save, log, verifyChain, reportHash, sha256, CHECKLISTS, buildChecklist };
