const express = require('express');
const { load, verifyChain, reportHash } = require('../db');
const { auth, requireRole } = require('../middleware/auth');
const anchor = require('../anchor');

const router = express.Router();
router.use(auth, requireRole('admin'));

// Full integrity check: the audit chain, every approved report, and the public anchors.
function fullVerify(db) {
  const chain = verifyChain(db);
  const byReport = new Map();
  (db.chain || []).forEach((e) => { if (e.meta && e.meta.kind === 'REPORT_APPROVED') byReport.set(e.meta.reportId, e.meta.hash); });
  const approved = (db.reports || []).filter((r) => r.status === 'APPROVED');
  const tampered = [];
  let checked = 0;
  approved.forEach((r) => {
    const sealed = byReport.get(r.id);
    if (!sealed) return; // sealed entry fell outside the retained window
    checked++;
    if (reportHash(r) !== sealed || r.integrityHash !== sealed) tampered.push(r.number);
  });
  const mismatches = [];
  (db.anchors || []).forEach((a) => {
    const e = (db.chain || []).find((x) => x.index === a.index);
    if (!e) { if (a.index > (chain.lastIndex ?? -1)) mismatches.push(a.index); return; }
    if (e.hash !== a.hash) mismatches.push(a.index);
  });
  const ok = chain.ok && !tampered.length && !mismatches.length;
  let reason = null;
  if (!chain.ok) reason = chain.reason + ' (entry #' + chain.brokenAt + ')';
  else if (tampered.length) reason = 'Approved report(s) changed after approval: ' + tampered.join(', ');
  else if (mismatches.length) reason = 'Public anchor does not match the chain — entries were removed or rewritten';
  return { ok, reason, chain, reports: { approved: approved.length, checked, tampered }, anchors: { count: (db.anchors || []).length, mismatches } };
}

router.get('/verify', (req, res) => res.json(fullVerify(load())));

router.get('/status', (req, res) => {
  const db = load();
  const v = verifyChain(db);
  res.json({
    length: (db.chain || []).length,
    lastIndex: v.lastIndex ?? null,
    lastHash: v.lastHash || null,
    anchors: db.anchors || [],
    configured: anchor.isConfigured(),
    contract: process.env.CONTRACT_ADDRESS || null,
    network: process.env.NETWORK_NAME || 'Polygon Amoy (testnet)',
  });
});

router.get('/recent', (req, res) => res.json((load().chain || []).slice(-12).reverse()));

router.post('/anchor', async (req, res) => {
  try { res.json(await anchor.anchorLatest()); } catch (e) { res.status(400).json({ error: e.message }); }
});

module.exports = router;
