# VitalOps Update — Sanitation Overhaul & Multi-Role Features

## Sanitation cycle (now accurate & staff-only)
- Real multi-stage cycle: `PENDING → ASSIGNED → IN_PROGRESS → QC_REVIEW → READY`, replacing the old two-timer demo cycle.
- Two checklist templates — `STANDARD` (4 tasks) and `DEEP` (7 tasks, terminal disinfection / PPE / UV-C) — chosen automatically from the discharged patient's isolation-precaution flag.
- **Only the `staff` role can claim a room, check off tasks, or advance/release it** (`backend/routes/rooms.js`). Admin, nurse and doctor now have read-only visibility into sanitation status — the "Advance manually" button available to everyone before has been removed for those roles.
- A room cannot be released back to admissions unless every checklist item is complete — enforced server-side, not just in the UI.
- Doctors/nurses/admin can flag a queued room for a deep clean; only staff perform the clean itself.
- A background fallback still auto-dispatches a virtual housekeeping crew if no staff member claims a room in time (keeps the original demo self-running), but any real staff claim immediately takes over.
- New admin-only sanitation performance report: completed cycles, average cycle time, deep-clean count, per-staff cycle counts.

## New: isolation precaution flag on patients
- Settable at registration/admission and toggleable anytime by doctor/nurse/admin (`PATCH /api/patients/:id/isolation`).
- Drives which sanitation cycle type (`STANDARD`/`DEEP`) a patient's room gets at discharge.

## New multi-function features for nurses
- **Care Tasks** (`/api/tasks`) — nurses/doctors create short-cycle nursing to-dos per patient (meds, observations) and mark them done.
- **Shift Handoff Notes** (`/api/tasks/handoff/notes`) — nurses leave ward notes for the next shift; visible to nurse/doctor/admin.
- Nurses can still view/update vitals and the patient roster exactly as before.

## New multi-function features for staff
- **Sanitation** is now staff's primary, actionable workflow (claim → checklist → QC → release).
- **Maintenance Requests** (`/api/maintenance`) — any role can report a facility issue; only staff resolve it, mirroring the sanitation separation of duties.
- Inventory management is unchanged.

## Backward compatibility
- `backend/db.js` migration backfills all new fields (`isolationPrecaution`, room `cycleType`/`checklist`/`assignedStaff*`/`history`, and new collections) on any existing `db.json`, so upgrading an already-running deployment won't break it.
- All previously existing routes, roles, and views behave the same unless explicitly called out above.

# Update 2 — Reports, prescriptions, nurse-only vitals, security

- **AI report generator:** doctor generates an AI draft from recorded facts, edits it, and approves it. Only approved reports reach the patient dashboard (invoice-style, numbered RPT-0001…, printable).
- **Prescription cards:** written by the doctor (never AI), visible to the patient and nurses while active, frozen onto the report at approval.
- **Vitals come only from nurses:** new patients show "Awaiting nurse check"; dashboards show who updated vitals and when.
- **Security:** rate limiting, helmet headers, no public default secrets in production (JWT_SECRET / ADMIN_CODE), password and email validation, 8-hour sessions, doctors can only access their own patients, vitals input whitelisted and range-checked.
- Passwords must now be at least 8 characters.

# Update 3 — Nurse and staff operations

- **Nurse:** medication round (given / held / missed with reason, double-dose block), call-bell queue, patient transport requests, equipment use, vitals history.
- **Staff:** ambulance booking with auto-dispatch queue (emergencies first), trip status flow, fleet maintenance; patient transport tasks; equipment cleaning and maintenance.
- **Patient:** call-nurse button with live status, vitals trend lines.
- **Admin:** read-only ambulance overview; cancelling a trip is a logged override.
- Used equipment can never be reissued without a cleaning step.

# Update 4 — Sanitation, diet, blockchain, PostgreSQL
- **Sanitation:** washroom/corridor/OR schedules with DUE/OVERDUE status and a required checklist; cleaning task board (nurses/doctors request, admin assigns, staff complete); admin overview with crew workload; admin can assign, reassign or force-release a room only with a logged reason. Bed checklists now include the attached washroom.
- **Diet plans** (AI draft → doctor approval → patient) and a **medicine schedule** on the patient page.
- **Blockchain:** SHA-256 hash-chained audit log, approved reports fingerprinted at approval, Verify page that detects edits/deletions, Solidity anchor contract + deploy script for Polygon Amoy.
- **PostgreSQL:** set `DATABASE_URL` and all data persists across restarts (JSONB document store).
- **Privacy/security:** no names or IDs sent to the AI; HTML injection neutralised in all text fields.
