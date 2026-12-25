const express = require('express');
const { load, save, log } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(auth);
const clean = (v, m) => String(v || '').trim().slice(0, m);

function offlinePlan(p) {
  const c = String(p.condition || '').toLowerCase();
  let plan, avoid;
  if (/cardi|heart|hypert|bp/.test(c)) {
    plan = 'Breakfast: oats or whole-grain toast with fruit\nLunch: grilled fish or lentils, vegetables, brown rice\nDinner: vegetable soup, chapati, steamed vegetables\nSnacks: fruit, unsalted nuts\nFluids: as advised by the doctor';
    avoid = 'Added salt, pickles, fried and processed food, red meat, sugary drinks';
  } else if (/diab|sugar/.test(c)) {
    plan = 'Breakfast: vegetable omelette or besan chilla\nLunch: whole grains, dal, vegetables, salad\nDinner: light, early; vegetables and protein\nSnacks: roasted chana, nuts\nFluids: water, unsweetened drinks';
    avoid = 'Sweets, refined flour, sweetened drinks, fruit juices, large portions of white rice';
  } else if (/kidney|renal/.test(c)) {
    plan = 'Breakfast: rice-based porridge or toast\nLunch: rice, low-potassium vegetables, small protein portion\nDinner: light khichdi, cooked vegetables\nFluids: only the amount set by the doctor';
    avoid = 'Salt, bananas, oranges, tomatoes, potatoes in large amounts, processed food';
  } else if (/pneum|resp|asthma|lung|infect/.test(c)) {
    plan = 'Breakfast: porridge or eggs with fruit\nLunch: protein (dal, chicken or fish), rice, vegetables\nDinner: warm soup, soft food\nSnacks: fruit, milk\nFluids: warm water and soups through the day';
    avoid = 'Cold drinks, very oily food, heavy late-night meals';
  } else {
    plan = 'Breakfast: whole grains with fruit or eggs\nLunch: rice or chapati, dal or lean protein, vegetables\nDinner: light meal with vegetables\nSnacks: fruit, curd\nFluids: water through the day';
    avoid = 'Excess salt, sugar, deep-fried and processed food';
  }
  return { plan: plan + '\n\nAI-generated draft — pending doctor review.', restrictions: avoid, generatedBy: 'Template (offline)' };
}

// Only age, gender, condition and vitals are sent to the AI — never a name or ID.
async function draftDiet(p) {
  if (!process.env.ANTHROPIC_API_KEY) return offlinePlan(p);
  try {
    const v = p.vitals ? `HR ${p.vitals.hr}, SpO2 ${p.vitals.spo2}%, BP ${p.vitals.bp}` : 'no vitals recorded';
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: process.env.CLAUDE_MODEL || 'claude-sonnet-4-6',
        max_tokens: 500,
        system:
          'You suggest a one-day hospital meal plan for a doctor to review. Use only the facts given. Give Breakfast, Lunch, Dinner, Snacks and Fluids lines, ' +
          'then a final line starting "Avoid:" listing foods to avoid. Keep it simple, widely available and non-prescriptive; never mention medicines or doses. ' +
          'End with exactly: "AI-generated draft — pending doctor review."',
        messages: [{ role: 'user', content: `Patient: ${p.age} years, ${p.gender}. Condition: ${p.condition}. ${v}. Isolation precautions: ${p.isolationPrecaution ? 'yes' : 'no'}.` }],
      }),
    });
    const data = await resp.json();
    if (data && data.content && data.content[0] && data.content[0].text) {
      const text = data.content[0].text.trim();
      const m = text.match(/^Avoid:\s*(.*)$/im);
      return { plan: text.replace(/^Avoid:.*$/im, '').trim(), restrictions: m ? m[1].trim() : '', generatedBy: 'AI (Claude)' };
    }
    console.error('Diet AI returned no usable content:', JSON.stringify(data));
  } catch (e) {
    console.error('Diet AI call failed, using template:', e.message);
  }
  return offlinePlan(p);
}

router.get('/', requireRole('admin', 'doctor', 'nurse', 'patient'), (req, res) => {
  const db = load();
  let list = db.diets || [];
  if (req.user.role === 'doctor') list = list.filter((d) => d.doctorId === req.user.profileId);
  else if (req.user.role === 'patient') list = list.filter((d) => d.patientId === req.user.profileId && d.status === 'APPROVED');
  else if (req.user.role === 'nurse') list = list.filter((d) => d.status === 'APPROVED');
  res.json(list);
});

router.post('/generate/:patientId', requireRole('doctor'), async (req, res) => {
  const p0 = load().patients.find((x) => x.id === req.params.patientId);
  if (!p0) return res.status(404).json({ error: 'Patient not found' });
  if (p0.doctorId !== req.user.profileId) return res.status(403).json({ error: 'Not your patient' });
  const d = await draftDiet(p0);
  const db = load();
  const p = db.patients.find((x) => x.id === req.params.patientId);
  const diet = {
    id: 'DIET-' + Date.now(), patientId: p.id, patientName: p.name, doctorId: req.user.profileId, doctorName: req.user.name,
    plan: d.plan, restrictions: d.restrictions, generatedBy: d.generatedBy, status: 'DRAFT', createdAt: Date.now(), approvedAt: null, approvedBy: null,
  };
  db.diets.unshift(diet);
  log(db, `Diet draft generated for ${p.name} by Dr. ${req.user.name} (${d.generatedBy})`);
  save(db);
  res.json(diet);
});

function ownDraft(req, res, db) {
  const d = (db.diets || []).find((x) => x.id === req.params.id);
  if (!d) { res.status(404).json({ error: 'Not found' }); return null; }
  if (d.doctorId !== req.user.profileId) { res.status(403).json({ error: 'Not your diet plan' }); return null; }
  if (d.status !== 'DRAFT') { res.status(400).json({ error: `Plan is already ${d.status.toLowerCase()}` }); return null; }
  return d;
}

router.patch('/:id', requireRole('doctor'), (req, res) => {
  const db = load();
  const d = ownDraft(req, res, db);
  if (!d) return;
  if (req.body.plan !== undefined) d.plan = clean(req.body.plan, 3000);
  if (req.body.restrictions !== undefined) d.restrictions = clean(req.body.restrictions, 500);
  save(db);
  res.json(d);
});

router.post('/:id/approve', requireRole('doctor'), (req, res) => {
  const db = load();
  const d = ownDraft(req, res, db);
  if (!d) return;
  if (d.plan.length < 20) return res.status(400).json({ error: 'Plan is too short to approve' });
  db.diets.forEach((x) => { if (x.patientId === d.patientId && x.status === 'APPROVED') x.status = 'REPLACED'; });
  d.status = 'APPROVED'; d.approvedAt = Date.now(); d.approvedBy = req.user.name;
  const p = db.patients.find((x) => x.id === d.patientId);
  if (p) p.timeline.unshift({ time: new Date().toLocaleString(), event: `Diet plan approved by Dr. ${req.user.name}` });
  log(db, `Dr. ${req.user.name} approved a diet plan for ${d.patientName}`);
  save(db);
  res.json(d);
});

router.post('/:id/reject', requireRole('doctor'), (req, res) => {
  const db = load();
  const d = ownDraft(req, res, db);
  if (!d) return;
  d.status = 'REJECTED';
  save(db);
  res.json(d);
});

module.exports = router;
