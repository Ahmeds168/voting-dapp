import { JsonRpcProvider, Contract, Interface, getAddress, isAddress } from "ethers";
import POLL_ABI from "./poll-abi.json";
import FACTORY_ABI from "./factory-abi.json";
import POLL_V2_ABI from "./poll-v2-abi.json";
import FACTORY_V2_ABI from "./factory-v2-abi.json";
import { PUBLIC_RPC_URL, EXPECTED_CHAIN_ID, FACTORY_ADDRESS, FACTORY_V2_ADDRESS } from "./contract-config";

// One shared read-only provider. Reading polls never needs a wallet.
let provider;
export function readProvider() {
  if (!provider) {
    provider = new JsonRpcProvider(PUBLIC_RPC_URL, EXPECTED_CHAIN_ID, { staticNetwork: true });
  }
  return provider;
}

export function pollContract(address, runner) {
  return new Contract(address, POLL_ABI, runner || readProvider());
}

export function factoryContract(runner) {
  return new Contract(FACTORY_ADDRESS, FACTORY_ABI, runner || readProvider());
}

export function pollV2Contract(address, runner) {
  return new Contract(address, POLL_V2_ABI, runner || readProvider());
}

export function factoryV2Contract(runner) {
  return new Contract(FACTORY_V2_ADDRESS, FACTORY_V2_ABI, runner || readProvider());
}

// V2 polls expose VERSION() == 2; V1 polls and the original contract revert.
export async function pollVersion(address) {
  try {
    return Number(await pollV2Contract(address).VERSION()) === 2 ? 2 : 1;
  } catch {
    return 1;
  }
}

// ---- Voter lists (PollFactoryV2) ----

// Turn pasted text (one address per line, or separated by commas/spaces)
// into a clean, de-duplicated list, plus anything that wasn't an address.
export function parseVoterList(text) {
  const parts = text.split(/[\s,;]+/).map((p) => p.trim()).filter(Boolean);
  const seen = new Set();
  const voters = [];
  const invalid = [];
  for (const p of parts) {
    if (!isAddress(p.toLowerCase())) {
      invalid.push(p);
      continue;
    }
    const a = getAddress(p.toLowerCase());
    if (!seen.has(a)) {
      seen.add(a);
      voters.push(a);
    }
  }
  return { voters, invalid, duplicates: parts.length - invalid.length - voters.length };
}

// Same tree shape the contract checks: OpenZeppelin standard tree, one address column.
// Loaded on demand so open polls don't download the Merkle code.
export async function buildVoterTree(voters) {
  const { StandardMerkleTree } = await import("@openzeppelin/merkle-tree");
  return StandardMerkleTree.of(voters.map((a) => [a]), ["address"]);
}

export function proofForVoter(tree, address) {
  if (!address) return null;
  const target = address.toLowerCase();
  for (const [i, [a]] of tree.entries()) {
    if (a.toLowerCase() === target) return tree.getProof(i);
  }
  return null;
}

const factoryV2Iface = new Interface(FACTORY_V2_ABI);

// Read a restricted poll's voter list from the factory's VoterList event in
// the poll's creation block, rebuild the tree and check it matches the root
// the poll enforces.
export async function loadVoterList(pollAddress, { attempts = 6 } = {}) {
  const poll = pollV2Contract(pollAddress);
  const [root, block] = await Promise.all([poll.eligibilityRoot(), poll.createdBlock()]);
  const topic = factoryV2Iface.getEvent("VoterList").topicHash;
  const filter = {
    address: FACTORY_V2_ADDRESS,
    fromBlock: Number(block),
    toBlock: Number(block),
    topics: [topic, "0x" + pollAddress.toLowerCase().slice(2).padStart(64, "0")],
  };
  // Public RPCs are load-balanced: right after a poll is created, the node that
  // answers may not have indexed that block's logs yet and returns nothing.
  // Retry with a growing delay before giving up.
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const logs = await readProvider().getLogs(filter);
      if (logs.length) {
        const parsed = factoryV2Iface.parseLog(logs[0]);
        const voters = [...parsed.args.voters];
        const tree = await buildVoterTree(voters);
        return { voters, tree, root, matches: tree.root.toLowerCase() === root.toLowerCase() };
      }
      lastErr = new Error("Voter list not found yet");
    } catch (err) {
      lastErr = err;
    }
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
  }
  throw lastErr;
}

export function shortAddr(addr) {
  return addr ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : "";
}

export function formatCountdown(seconds) {
  if (seconds <= 0) return "Voting closed";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (d > 0) return `${d}d ${h}h remaining`;
  if (h > 0) return `${h}h ${m}m remaining`;
  if (m > 0) return `${m}m ${s}s remaining`;
  return `${s}s remaining`;
}

// Solidity checks string length in bytes, so the form does too.
export function byteLength(str) {
  return new TextEncoder().encode(str).length;
}

export function friendlyError(err) {
  if (err?.code === "ACTION_REJECTED" || err?.code === 4001) {
    return "You cancelled the request in your wallet.";
  }
  const msg = err?.revert?.name || err?.reason || err?.shortMessage || "";
  if (/NotEligible/.test(msg)) return "This wallet isn't on the poll's voter list.";
  if (/AlreadyVoted/.test(msg)) return "This wallet has already voted.";
  if (/VotingEnded/.test(msg)) return "Voting has closed.";
  return err?.reason || err?.shortMessage || "Transaction failed.";
}

// ---- Mobile wallets ----
// Phone browsers have no injected wallet; MetaMask's universal link opens
// the same page inside the MetaMask app's built-in browser instead.
export function isMobileBrowser() {
  return typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

export function metamaskAppLink() {
  const { host, pathname, search } = window.location;
  return `https://metamask.app.link/dapp/${host}${pathname}${search}`;
}

// ---- Path routing (History API) ----
export function navigate(path, { replace = false } = {}) {
  if (replace) window.history.replaceState(null, "", path);
  else window.history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
