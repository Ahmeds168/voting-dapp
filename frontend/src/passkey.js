// Passkey ("vote with fingerprint") support.
//
// How it works:
//  - The phone creates a passkey: a P-256 key pair whose private half never
//    leaves its secure chip and is unlocked with the fingerprint / face / PIN.
//  - The passkey's public key owns a Coinbase Smart Wallet (an ERC-4337
//    contract account). Its address is known before it is deployed, and it is
//    deployed automatically with the voter's first vote.
//  - A vote is a "user operation" signed by the passkey. Pimlico's bundler
//    puts it on-chain and Pimlico's paymaster pays the gas, so voters need no
//    wallet app and no ETH.
//
// This file is loaded on demand (dynamic import), so visitors who never use
// passkeys don't download viem.

import { createPublicClient, http, concat, sha256, toBytes, toHex, encodeAbiParameters, stringToHex } from "viem";
import { sepolia } from "viem/chains";
import {
  createWebAuthnCredential,
  toWebAuthnAccount,
  toCoinbaseSmartAccount,
  createBundlerClient,
  createPaymasterClient,
} from "viem/account-abstraction";
import { P256, PublicKey, WebAuthnP256 } from "ox";
import POLL_ABI from "./poll-abi.json";
import POLL_V2_ABI from "./poll-v2-abi.json";
import { PUBLIC_RPC_URL, EXPECTED_CHAIN_ID } from "./contract-config";
import { BUNDLER_URL, SPONSORSHIP_POLICY_ID, USE_PAYMASTER } from "./passkey-config";

const STORAGE_KEY = "voting-passkey-v1";
const PASSKEY_NAME = "Onchain Voting";

const chain = EXPECTED_CHAIN_ID === sepolia.id ? sepolia : { ...sepolia, id: EXPECTED_CHAIN_ID, name: "Local" };

let publicClient;
function client() {
  if (!publicClient) publicClient = createPublicClient({ chain, transport: http(PUBLIC_RPC_URL) });
  return publicClient;
}

// ---- Credential storage (public data only: id + public key) ----

export function loadCredential() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw);
    return c?.id && c?.publicKey ? c : null;
  } catch {
    return null;
  }
}

function saveCredential(c) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ id: c.id, publicKey: c.publicKey }));
}

export function forgetCredential() {
  localStorage.removeItem(STORAGE_KEY);
}

// ---- Create / restore ----

/** Create a new passkey on this device (one fingerprint touch). */
export async function createPasskey() {
  const credential = await createWebAuthnCredential({ name: PASSKEY_NAME });
  saveCredential(credential);
  return { id: credential.id, publicKey: credential.publicKey };
}

// The browser never hands out a passkey's public key after creation. To use an
// existing passkey on a new device (passkeys sync through Google Password
// Manager / iCloud Keychain) we recover it from signatures: each P-256
// signature fits exactly two possible public keys, so two signatures over
// different challenges pin it down.
function candidatesFrom({ metadata, signature }) {
  const payload = sha256(
    concat([metadata.authenticatorData, sha256(toBytes(metadata.clientDataJSON))])
  );
  const keys = [];
  for (const yParity of [0, 1]) {
    try {
      keys.push(PublicKey.toHex(P256.recoverPublicKey({ payload, signature: { ...signature, yParity } }), { includePrefix: false }));
    } catch {
      /* not a valid point for this parity */
    }
  }
  return keys;
}

function randomChallenge() {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

/** Use a passkey that already exists (e.g. synced from another phone). Two touches. */
export async function restorePasskey() {
  const first = await WebAuthnP256.sign({ challenge: randomChallenge() });
  const second = await WebAuthnP256.sign({ challenge: randomChallenge(), credentialId: first.raw.id });
  const a = candidatesFrom(first);
  const b = new Set(candidatesFrom(second));
  const match = a.find((k) => b.has(k));
  if (!match) throw new Error("Couldn't read that passkey. Please try again.");
  const credential = { id: first.raw.id, publicKey: `0x${match.replace(/^0x/, "")}` };
  saveCredential(credential);
  return credential;
}

// ---- Smart wallet ----

// viem's placeholder passkey signature uses a short origin
// ("https://sign.coinbase.com"). The real signature contains this site's
// origin, so it's bigger and the gas estimate came out too low. Use a
// placeholder with the same shape and size as a real signature from here.
function realisticStubSignature() {
  const origin = typeof window !== "undefined" ? window.location.origin : "https://onchain-voting-dapp.vercel.app";
  const clientDataJSON = JSON.stringify({
    type: "webauthn.get",
    challenge: "A".repeat(43),
    origin,
    crossOrigin: false,
  });
  const webauthn = encodeAbiParameters(
    [
      {
        type: "tuple",
        components: [
          { name: "authenticatorData", type: "bytes" },
          { name: "clientDataJSON", type: "bytes" },
          { name: "challengeIndex", type: "uint256" },
          { name: "typeIndex", type: "uint256" },
          { name: "r", type: "uint256" },
          { name: "s", type: "uint256" },
        ],
      },
    ],
    [
      {
        authenticatorData: `0x${"49".repeat(32)}0500000000`,
        clientDataJSON: stringToHex(clientDataJSON),
        challengeIndex: 23n,
        typeIndex: 1n,
        r: BigInt(`0x${"7a".repeat(32)}`),
        s: BigInt(`0x${"1b".repeat(31)}01`),
      },
    ]
  );
  return encodeAbiParameters(
    [{ type: "tuple", components: [{ name: "ownerIndex", type: "uint8" }, { name: "signatureData", type: "bytes" }] }],
    [{ ownerIndex: 0, signatureData: webauthn }]
  );
}

async function smartAccount(credential) {
  const owner = toWebAuthnAccount({ credential: { id: credential.id, publicKey: credential.publicKey } });
  const account = await toCoinbaseSmartAccount({ client: client(), owners: [owner], version: "1.1" });
  account.getStubSignature = async () => realisticStubSignature();
  return account;
}

/** The voter's smart-wallet address for this passkey (works before deployment). */
export async function passkeyAddress(credential) {
  return (await smartAccount(credential)).address;
}

// ---- Voting ----

async function bundlerRpc(method, params = []) {
  const res = await fetch(BUNDLER_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return res.json();
}

// Pimlico reports where a user operation is: not_found, not_submitted,
// submitted, rejected, reverted, included, failed, queued.
async function opStatus(hash) {
  try {
    const json = await bundlerRpc("pimlico_getUserOperationStatus", [hash]);
    return json.result?.status || (json.error ? `error: ${json.error.message}` : "unknown");
  } catch {
    return "unknown";
  }
}

async function gasPrice() {
  // Pimlico's bundler expects fees from pimlico_getUserOperationGasPrice.
  const res = await fetch(BUNDLER_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "pimlico_getUserOperationGasPrice", params: [] }),
  });
  const json = await res.json();
  if (json.error || !json.result?.fast) throw new Error(json.error?.message || "Couldn't get a gas price");
  return {
    maxFeePerGas: BigInt(json.result.fast.maxFeePerGas),
    maxPriorityFeePerGas: BigInt(json.result.fast.maxPriorityFeePerGas),
  };
}

/**
 * Cast a sponsored vote from the passkey's smart wallet.
 * @param {object} p
 * @param {string} p.pollAddress
 * @param {number} p.version 1 or 2
 * @param {number} p.candidateIndex
 * @param {string[]} [p.proof] Merkle proof (V2 voter-list polls)
 * @param {(msg: string) => void} [p.onStatus]
 */
export async function voteWithPasskey({ credential, pollAddress, version, candidateIndex, proof = [], onStatus }) {
  if (!BUNDLER_URL) throw new Error("Fingerprint voting isn't set up on this site yet.");
  const account = await smartAccount(credential);
  const bundler = createBundlerClient({
    account,
    client: client(),
    transport: http(BUNDLER_URL),
    paymaster: USE_PAYMASTER ? createPaymasterClient({ transport: http(BUNDLER_URL) }) : undefined,
    paymasterContext: USE_PAYMASTER && SPONSORSHIP_POLICY_ID ? { sponsorshipPolicyId: SPONSORSHIP_POLICY_ID } : undefined,
    userOperation: { estimateFeesPerGas: gasPrice },
  });

  const call =
    version === 2
      ? { to: pollAddress, abi: POLL_V2_ABI, functionName: "vote", args: [BigInt(candidateIndex), proof] }
      : { to: pollAddress, abi: POLL_ABI, functionName: "vote", args: [BigInt(candidateIndex)] };

  // Newer Sepolia rules (e.g. EIP-8037 state-gas metering for the wallet's
  // first, deploying vote) can need more preVerificationGas than the bundler
  // estimates. The bundler says exactly how much ("required: N, got: M"), so
  // retry once or twice with that amount plus a margin.
  // Prepare (gas + Pimlico's signed sponsorship), sign that exact operation
  // with the passkey, and send it unchanged: the paymaster's signature covers
  // the gas fields, so nothing may change after it signs. If the bundler or
  // paymaster asks for more preVerificationGas (Sepolia's EIP-8037 state gas
  // for a wallet's first, deploying vote), prepare again with that amount.
  const sender = createBundlerClient({ client: client(), transport: http(BUNDLER_URL) });
  // Under Sepolia's EIP-8037 pricing, new storage costs ~108k gas per slot, so
  // creating the wallet (first vote) needs far more verification gas than
  // bundlers estimate (Pimlico reported "AA13 initCode failed or OOG"). The
  // vote itself also writes new slots. Unused gas isn't charged, and these are
  // set before the paymaster signs.
  const deployed = ((await client().getCode({ address: account.address })) || "0x") !== "0x";
  const limits = {
    ...(deployed ? {} : { verificationGasLimit: 2_500_000n }),
    callGasLimit: 700_000n,
  };
  let preVerificationGas;
  let hash;
  for (let attempt = 0; ; attempt++) {
    try {
      onStatus?.(attempt === 0 ? "Preparing your vote…" : "Adjusting the gas and preparing again…");
      const prepared = await bundler.prepareUserOperation({
        calls: [call],
        ...limits,
        ...(preVerificationGas ? { preVerificationGas } : {}),
      });
      onStatus?.(attempt === 0 ? "Touch the fingerprint sensor to sign your vote…" : "Touch the sensor once more…");
      const signature = await account.signUserOperation(prepared);
      const { account: _a, calls: _c, ...op } = prepared;
      hash = await sender.sendUserOperation({ ...op, signature, entryPointAddress: account.entryPoint.address });
      break;
    } catch (err) {
      const text = `${err?.details || ""} ${err?.shortMessage || ""} ${err?.message || ""}`;
      const m = text.match(/preVerificationGas[\s\S]*?required:?\s*(\d+)/i);
      if (!m || attempt >= 2) throw err;
      preVerificationGas = (BigInt(m[1]) * 115n) / 100n + 5_000n;
    }
  }

  // Wait for inclusion, showing the bundler's status so a stuck vote is visible.
  const started = Date.now();
  let receipt = null;
  let status = "submitted";
  while (Date.now() - started < 150_000) {
    const secs = Math.round((Date.now() - started) / 1000);
    onStatus?.(`Sending your vote to the blockchain… (${secs}s, status: ${status})`);
    try {
      receipt = await bundler.getUserOperationReceipt({ hash });
      if (receipt) break;
    } catch {
      /* not mined yet */
    }
    status = await opStatus(hash);
    if (["rejected", "reverted", "failed"].includes(status)) {
      throw new Error(`The vote was ${status} by the network. Vote ID: ${hash}`);
    }
    await new Promise((r) => setTimeout(r, 4000));
  }
  if (!receipt) {
    throw new Error(`Your vote hasn't been included yet (status: ${status}). Vote ID: ${hash}`);
  }
  if (!receipt.success) throw new Error("The vote didn't go through on-chain.");
  return receipt;
}

/** Turn passkey / bundler errors into plain sentences. */
export function passkeyErrorMessage(err) {
  // viem nests the contract's custom error (e.g. NotEligible) inside the bundler error.
  const errorName = err?.walk?.((e) => e?.data?.errorName)?.data?.errorName || "";
  const msg = `${errorName} ${err?.shortMessage || ""} ${err?.details || ""} ${err?.message || ""}`;
  if (err?.name === "NotAllowedError" || /NotAllowedError|not allowed|cancel/i.test(msg)) return "The fingerprint request was cancelled.";
  if (/NotEligible/.test(msg)) return "This voting address isn't on the poll's voter list.";
  if (/AlreadyVoted|already voted/i.test(msg)) return "This voting address has already voted.";
  if (/VotingEnded|Voting has ended/.test(msg)) return "Voting has closed.";
  if (/AA13|AA40|AA41|AA51|OOG|out of gas/i.test(msg)) return `The vote ran out of gas on the network. Details: ${detail(err)}`;
  if (/preVerificationGas|gas limit|GasLimit/i.test(msg)) return `The vote's gas estimate was rejected. Please try again. Details: ${detail(err)}`;
  if (/sponsor|paymaster|policy/i.test(msg)) return `Free voting isn't available right now (the gas sponsor refused). Details: ${detail(err)}`;
  if (/Vote ID: 0x/.test(msg)) return err.message;
  if (/Failed to fetch|NetworkError|Load failed|HTTP request failed|timed out|TimeoutError/i.test(msg)) return "Couldn't reach the voting service. Check your internet connection and try again.";
  if (/not supported|PublicKeyCredential/i.test(msg)) return "This browser doesn't support passkeys. Try Chrome on Android or Safari on iPhone.";
  return `Something went wrong. Details: ${detail(err)}`;
}

// The most specific message in viem's error chain, shortened, for the screen.
function detail(err) {
  let deepest = err;
  err?.walk?.((e) => {
    deepest = e;
    return false;
  });
  const text = deepest?.details || deepest?.shortMessage || deepest?.message || err?.message || "unknown error";
  return String(text).replace(/\s+/g, " ").slice(0, 220);
}
