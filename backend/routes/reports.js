const express = require('express');
const { load, save, log, reportHash } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(auth);

const clean = (v, max) => String(v || '').trim().slice(0, max);

// Builds the plain-facts block that both the AI and the offline template use.
function factsFor(p, doctor) {
  const v = p.vitals;
  const vit = v
    ? `HR ${v.hr} bpm, SpO2 ${v.spo2}%, BP ${v.bp}, RR ${v.rr} (recorded by a nurse on ${new Date(p.vitalsUpdatedAt || Date.now()).toLocaleString()})`
    : 'No vitals have been recorded by a nurse yet';
  // Names are stripped from timeline text before anything leaves the server.
  const events = (p.timeline || []).slice(0, 8).map((t) => `- ${t.time}: ${String(t.event).replace(/\s+by\s+.*$/i, '')}`).join('\n');
  return [
    `Patient: ${p.age} years, ${p.gender} (name withheld for privacy)`,
    `Condition: ${p.condition}`,
    `Treating specialty: ${doctor ? doctor.specialty : 'unassigned'}`,
    `Bed: ${p.bedId || 'none'}${p.isolationPrecaution ? ' — isolation precautions in effect' : ''}`,
    `Risk level: ${p.riskLevel}`,
    `Latest vitals: ${vit}`,
    `Admitted: ${new Date(p.admittedAt).toLocaleString()}${p.dischargedAt ? ' · Discharged: ' + new Date(p.dischargedAt).toLocaleString() : ' · Still admitted'}`,
    `Recent timeline:\n${events || '- none'}`,
  ].join('\n');
}

function offlineSummary(p, doctor) {
  const v = p.vitals;
  return [
    `Summary: ${p.name} (${p.age}, ${p.gender}) is under the care of ${doctor ? doctor.name : 'the care team'} for ${p.condition}.${p.isolationPrecaution ? ' Isolation precautions are in effect.' : ''}`,
    '',
    `Current status: ${
      v
        ? `Latest nurse-recorded vitals are HR ${v.hr} bpm, SpO2 ${v.spo2}%, BP ${v.bp}, RR ${v.rr}. Risk level is ${p.riskLevel}.`
        : 'No vitals have been recorded by a nurse yet, so risk could not be assessed.'
    } ${p.dischargedAt ? 'The patient has been discharged.' : 'The patient remains admitted.'}`,
    '',
    'Follow-up: Continue monitoring as directed by the treating doctor and review medicines on the prescription card.',
    '',
    'AI-generated draft — pending doctor review.',
  ].join('\n');
}

async function draftSummary(p, doctor) {
  if (!process.env.ANTHROPIC_API_KEY) return { text: offlineSummary(p, doctor), generatedBy: 'Template (offline)' };
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: process.env.CLAUDE_MODEL || 'claude-sonnet-4-6',
        max_tokens: 600,
        system:
          'You draft a patient progress report for a doctor to review and approve. Use ONLY the facts provided. ' +
          'Never invent diagnoses, test results, allergies or medicines, and never recommend specific drugs or doses. ' +
          'If information is missing, say it is missing. Write 120-180 words in plain language with three short parts: ' +
          'Summary, Current status, Follow-up (general, non-prescriptive). ' +
          'End with exactly: "AI-generated draft — pending doctor review."',
        messages: [{ role: 'user', content: factsFor(p, doctor) }],
      }),
    });
    const data = await resp.json();
    if (data && data.content && data.content[0] && data.content[0].text)
      return { text: data.content[0].text.trim(), generatedBy: 'AI (Claude)' };
    console.error('Report AI returned no usable content, using template:', JSON.stringify(data));
  } catch (e) {
    console.error('Report AI call failed, using template:', e.message);
  }
  return { text: offlineSummary(p, doctor), generatedBy: 'Template (offline)' };
}

// Every patient this doctor has treated — including discharged ones, so a
// discharge report can still be written after the bed is released.
router.get('/patients', requireRole('doctor'), (req, res) => {
  const db = load();
  res.json(
    db.patients
      .filter((p) => p.doctorId === req.user.profileId)
      .map((p) => ({ id: p.id, name: p.name, condition: p.condition, discharged: !!p.dischargedAt }))
  );
});

// Doctors see their own reports in every state, patients see only their own
// APPROVED ones, admin sees everything (read-only).
router.get('/', requireRole('admin', 'doctor', 'patient'), (req, res) => {
  const db = load();
  let list = db.reports || [];
  if (req.user.role === 'doctor') list = list.filter((r) => r.doctorId === req.user.profileId);
  else if (req.user.role === 'patient')
    list = list.filter((r) => r.patientId === req.user.profileId && r.status === 'APPROVED');
  res.json(list);
});

router.post('/generate/:patientId', requireRole('doctor'), async (req, res) => {
  const db0 = load();
  const p0 = db0.patients.find((x) => x.id === req.params.patientId);
  if (!p0) return res.status(404).json({ error: 'Patient not found' });
  if (p0.doctorId !== req.user.profileId) return res.status(403).json({ error: 'Not your patient' });

  const doctor = db0.doctors.find((d) => d.id === req.user.profileId);
  const { text, generatedBy } = await draftSummary(p0, doctor);

  // Reload before saving — the AI call can take seconds and data may have changed.
  const db = load();
  const p = db.patients.find((x) => x.id === req.params.patientId);
  const v = p.vitals;
  const report = {
    id: 'REP-' + Date.now(),
    number: null,
    patientId: p.id,
    patientName: p.name,
    patientAge: p.age,
    patientGender: p.gender,
    doctorId: req.user.profileId,
    doctorName: req.user.name,
    doctorSpecialty: doctor ? doctor.specialty : '',
    diagnosis: p.condition,
    summary: text,
    doctorNotes: '',
    vitals: v ? { ...v, recordedBy: p.vitalsUpdatedBy, recordedAt: p.vitalsUpdatedAt } : null,
    riskLevel: p.riskLevel,
    prescriptions: [],
    status: 'DRAFT',
    generatedBy,
    createdAt: Date.now(),
    approvedAt: null,
    approvedBy: null,
  };
  db.reports.unshift(report);
  log(db, `Report draft generated for ${p.name} by Dr. ${req.user.name} (${generatedBy})`);
  save(db);
  res.json(report);
});

function ownDraft(req, res, db) {
  const r = (db.reports || []).find((x) => x.id === req.params.id);
  if (!r) { res.status(404).json({ error: 'Not found' }); return null; }
  if (r.doctorId !== req.user.profileId) { res.status(403).json({ error: 'Not your report' }); return null; }
  if (r.status !== 'DRAFT') { res.status(400).json({ error: `Report is already ${r.status.toLowerCase()}` }); return null; }
  return r;
}

router.patch('/:id', requireRole('doctor'), (req, res) => {
  const db = load();
  const r = ownDraft(req, res, db);
  if (!r) return;
  if (req.body.summary !== undefined) r.summary = clean(req.body.summary, 4000);
  if (req.body.diagnosis !== undefined) r.diagnosis = clean(req.body.diagnosis, 200);
  if (req.body.doctorNotes !== undefined) r.doctorNotes = clean(req.body.doctorNotes, 1000);
  save(db);
  res.json(r);
});

// Approval publishes the report to the patient's dashboard, stamps a
// sequential report number, and freezes a copy of the active prescription.
router.post('/:id/approve', requireRole('doctor'), (req, res) => {
  const db = load();
  const r = ownDraft(req, res, db);
  if (!r) return;
  if (!r.summary || r.summary.length < 20) return res.status(400).json({ error: 'Summary is too short to approve' });

  db.reportCounter = (db.reportCounter || 0) + 1;
  r.number = 'RPT-' + String(db.reportCounter).padStart(4, '0');
  r.status = 'APPROVED';
  r.approvedAt = Date.now();
  r.approvedBy = req.user.name;
  r.prescriptions = (db.prescriptions || [])
    .filter((x) => x.patientId === r.patientId && x.doctorId === r.doctorId && x.status === 'ACTIVE')
    .map((x) => ({ id: x.id, issuedAt: x.createdAt, note: x.note, items: x.items }));

  r.integrityHash = reportHash(r);
  const p = db.patients.find((x) => x.id === r.patientId);
  if (p) p.timeline.unshift({ time: new Date().toLocaleString(), event: `Report ${r.number} approved by Dr. ${req.user.name}` });
  log(db, `Dr. ${req.user.name} approved report ${r.number} for ${r.patientName}`, { kind: 'REPORT_APPROVED', reportId: r.id, hash: r.integrityHash });
  save(db);
  res.json(r);
});

router.post('/:id/reject', requireRole('doctor'), (req, res) => {
  const db = load();
  const r = ownDraft(req, res, db);
  if (!r) return;
  r.status = 'REJECTED';
  log(db, `Dr. ${req.user.name} rejected a report draft for ${r.patientName}`);
  save(db);
  res.json(r);
});

module.exports = router;
