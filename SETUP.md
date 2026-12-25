# VitalOps — Setup guide

## 1. Run locally
```
cd backend
npm install
node server.js
```
Open http://localhost:4000. Without `DATABASE_URL` it stores data in `backend/db.json`.

## 2. PostgreSQL (Supabase) — persistent data
1. supabase.com → New project → save the database password.
2. Click **Connect** → copy the **Session pooler** connection string.
3. Render → your service → **Environment** → add `DATABASE_URL` = that string (replace `[YOUR-PASSWORD]`).
4. Save. The table is created automatically on first start; the log shows `Database: PostgreSQL`.

Data now survives restarts and redeploys.

## 3. Blockchain anchoring (Polygon Amoy testnet — free)
The tamper-evident audit chain works with **no setup**. This step adds public, on-chain proof.
1. Install **MetaMask**, create a **new wallet used only for this project**.
2. Add the Polygon Amoy network (chainlist.org → search "Amoy") and get free test coins from a faucet (search "Polygon Amoy faucet").
3. MetaMask → ⋮ → Account details → **Show private key** (keep it secret).
4. Get an RPC URL (the public one on chainlist, or a free Alchemy/Infura key).
5. On your computer, inside `backend/`:
   ```
   RPC_URL=<your rpc url> PRIVATE_KEY=<your key> npm run deploy-contract
   ```
   (Windows PowerShell: `$env:RPC_URL="..."; $env:PRIVATE_KEY="..."; npm run deploy-contract`)
   It prints the **contract address**.
6. Render → Environment → add `RPC_URL`, `PRIVATE_KEY`, `CONTRACT_ADDRESS`. Optional: `ANCHOR_INTERVAL_MIN=30` to anchor automatically.
7. Admin → **Blockchain** → *Anchor latest fingerprint now*. Put the contract address link
   `https://amoy.polygonscan.com/address/<CONTRACT_ADDRESS>` in your README.

Never put `PRIVATE_KEY` in GitHub or in chat — only in Render's Environment.
Only a 64-character fingerprint goes on-chain, never patient data.

## 4. Environment variables
| Key | Purpose |
|---|---|
| `JWT_SECRET` | login signing (required in production) |
| `ADMIN_CODE` | code needed to register an admin (required) |
| `DATABASE_URL` | PostgreSQL connection string |
| `ANTHROPIC_API_KEY`, `CLAUDE_MODEL` | live AI (optional; offline templates otherwise) |
| `RPC_URL`, `PRIVATE_KEY`, `CONTRACT_ADDRESS` | blockchain anchoring |
| `ANCHOR_INTERVAL_MIN` | auto-anchor every N minutes (optional) |

## 5. Tamper demo for the video
1. Admin → **Blockchain** shows "Integrity verified".
2. Stop the server, open `backend/db.json` (local mode), change the text of an approved report or any entry in `chain`.
3. Start the server → Admin → Blockchain → **TAMPERING DETECTED**.

## 6. Notes
- Use fake patient data only. Names/IDs are removed before anything is sent to the AI.
- Passwords need at least 8 characters.
