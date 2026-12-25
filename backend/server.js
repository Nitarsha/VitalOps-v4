require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const { router: authRouter } = require('./routes/auth');
const patientsRouter = require('./routes/patients');
const doctorsRouter = require('./routes/doctors');
const staffRouter = require('./routes/staff');
const roomsRouter = require('./routes/rooms');
const inventoryRouter = require('./routes/inventory');
const requestsRouter = require('./routes/requests');
const chatRouter = require('./routes/chat');
const searchRouter = require('./routes/search');
const simulationRouter = require('./routes/simulation');
const auditRouter = require('./routes/audit');
const appointmentsRouter = require('./routes/appointments');
const orScheduleRouter = require('./routes/orSchedule');
const bedsRouter = require('./routes/beds');
const tasksRouter = require('./routes/tasks');
const maintenanceRouter = require('./routes/maintenance');
const reportsRouter = require('./routes/reports');
const prescriptionsRouter = require('./routes/prescriptions');
const nursingRouter = require('./routes/nursing');
const opsRouter = require('./routes/ops');
const sanitationRouter = require('./routes/sanitation');
const dietsRouter = require('./routes/diets');
const chainRouter = require('./routes/chain');
const { initDb } = require('./db');

const app = express();
app.set('trust proxy', 1); // Render sits behind a proxy; needed for correct rate-limit IPs

// Security headers. CSP is off only because the frontend uses inline scripts.
app.use(helmet({ contentSecurityPolicy: false }));
// Frontend is served from this same server, so cross-origin access stays closed unless configured.
app.use(cors({ origin: process.env.CORS_ORIGIN || false }));
app.use(express.json({ limit: '100kb' }));
// Stored-XSS guard: angle brackets are swapped for look-alike characters in every incoming text field,
// so nothing a user types can ever be interpreted as HTML by the dashboards.
function defang(v) {
  if (typeof v === 'string') return v.replace(/</g, '‹').replace(/>/g, '›');
  if (Array.isArray(v)) return v.map(defang);
  if (v && typeof v === 'object') { for (const k of Object.keys(v)) v[k] = defang(v[k]); }
  return v;
}
app.use((req, res, next) => { if (req.body) req.body = defang(req.body); next(); });

// Brute-force protection on login/register, plus a general API cap.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts — please wait 15 minutes and try again.' },
});
const apiLimiter = rateLimit({ windowMs: 60 * 1000, max: 300, standardHeaders: true, legacyHeaders: false });
app.use('/api/auth', authLimiter);
app.use('/api', apiLimiter);

app.use('/api/auth', authRouter);
app.use('/api/patients', patientsRouter);
app.use('/api/doctors', doctorsRouter);
app.use('/api/staff', staffRouter);
app.use('/api/rooms', roomsRouter);
app.use('/api/inventory', inventoryRouter);
app.use('/api/requests', requestsRouter);
app.use('/api/chat', chatRouter);
app.use('/api/search', searchRouter);
app.use('/api/simulation', simulationRouter);
app.use('/api/audit', auditRouter);
app.use('/api/appointments', appointmentsRouter);
app.use('/api/or-schedule', orScheduleRouter);
app.use('/api/beds', bedsRouter);
app.use('/api/tasks', tasksRouter);
app.use('/api/maintenance', maintenanceRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/prescriptions', prescriptionsRouter);
app.use('/api/nursing', nursingRouter);
app.use('/api/ops', opsRouter);
app.use('/api/sanitation', sanitationRouter);
app.use('/api/diets', dietsRouter);
app.use('/api/chain', chainRouter);

// Serves the frontend directly — one server, one command, one port.
app.use(express.static(path.join(__dirname, '../frontend')));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, '../frontend/index.html')));

const PORT = process.env.PORT || 4000;
initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`\n  VitalOps backend + frontend running → http://localhost:${PORT}\n`);
      if (!process.env.ANTHROPIC_API_KEY) {
        console.log('  ANTHROPIC_API_KEY not set — AI assistant is running in offline fallback mode.\n');
      }
    });
    const mins = Number(process.env.ANCHOR_INTERVAL_MIN || 0);
    if (mins > 0) {
      const anchor = require('./anchor');
      setInterval(() => anchor.anchorLatest().catch((e) => console.error('Auto-anchor failed:', e.message)), mins * 60000);
    }
  })
  .catch((e) => {
    console.error('Could not start — database error:', e.message);
    process.exit(1);
  });
