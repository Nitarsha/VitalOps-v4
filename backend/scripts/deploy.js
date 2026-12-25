// One-time deploy of the anchor contract:   RPC_URL=... PRIVATE_KEY=... node scripts/deploy.js
const fs = require('fs');
const path = require('path');
const solc = require('solc');
const { ethers } = require('ethers');

(async () => {
  if (!process.env.RPC_URL || !process.env.PRIVATE_KEY) { console.error('Set RPC_URL and PRIVATE_KEY first.'); process.exit(1); }
  const src = fs.readFileSync(path.join(__dirname, '../contracts/VitalOpsAnchor.sol'), 'utf8');
  const out = JSON.parse(solc.compile(JSON.stringify({
    language: 'Solidity', sources: { 'VitalOpsAnchor.sol': { content: src } },
    settings: { outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
  })));
  if (out.errors && out.errors.some((e) => e.severity === 'error')) { console.error(out.errors.map((e) => e.formattedMessage).join('\n')); process.exit(1); }
  const c = out.contracts['VitalOpsAnchor.sol'].VitalOpsAnchor;
  const wallet = new ethers.Wallet(process.env.PRIVATE_KEY, new ethers.JsonRpcProvider(process.env.RPC_URL));
  const factory = new ethers.ContractFactory(c.abi, '0x' + c.evm.bytecode.object, wallet);
  const contract = await factory.deploy();
  await contract.waitForDeployment();
  console.log('\nContract deployed at:', await contract.getAddress());
  console.log('Put this in Render as CONTRACT_ADDRESS.\n');
})().catch((e) => { console.error(e.message); process.exit(1); });
