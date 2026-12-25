const { load, save, log, verifyChain } = require('./db');

const ABI = [
  'function anchor(bytes32 hash, uint256 index) external',
  'function count() view returns (uint256)',
  'function verify(bytes32 hash) view returns (bool)',
];

const isConfigured = () => !!(process.env.RPC_URL && process.env.PRIVATE_KEY && process.env.CONTRACT_ADDRESS);
const explorerTx = (h) => (process.env.EXPLORER_TX_URL || 'https://amoy.polygonscan.com/tx/') + h;

// Writes ONLY the latest chain hash (a 64-character fingerprint) to the public
// blockchain — never any patient data.
async function anchorLatest() {
  if (!isConfigured()) throw new Error('Blockchain not configured — set RPC_URL, PRIVATE_KEY and CONTRACT_ADDRESS');
  const db0 = load();
  const v = verifyChain(db0);
  if (!v.ok) throw new Error('Refusing to anchor: the audit chain failed verification');
  if (v.lastIndex < 0) throw new Error('Nothing to anchor yet');
  if ((db0.anchors || []).some((a) => a.hash === v.lastHash)) throw new Error('This state is already anchored');
  const { ethers } = require('ethers');
  const provider = new ethers.JsonRpcProvider(process.env.RPC_URL);
  const wallet = new ethers.Wallet(process.env.PRIVATE_KEY, provider);
  const contract = new ethers.Contract(process.env.CONTRACT_ADDRESS, ABI, wallet);
  const tx = await contract.anchor('0x' + v.lastHash, v.lastIndex);
  const receipt = await tx.wait();
  const db = load();
  const a = { index: v.lastIndex, hash: v.lastHash, txHash: receipt.hash, url: explorerTx(receipt.hash), at: Date.now() };
  db.anchors.unshift(a);
  log(db, `Audit chain anchored on the blockchain (entry #${v.lastIndex})`);
  save(db);
  return a;
}

module.exports = { isConfigured, anchorLatest, explorerTx };
