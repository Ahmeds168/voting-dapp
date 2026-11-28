// Fingerprint (passkey) voting settings. Kept separate from passkey.js so the
// rest of the app can check whether the feature is on without loading viem.
//
// Set VITE_PIMLICO_API_KEY in Vercel (Project → Settings → Environment
// Variables) to switch the feature on. Pimlico's free plan covers Sepolia.
// Optionally set VITE_PIMLICO_SPONSORSHIP_POLICY_ID to apply limits you
// create in the Pimlico dashboard. VITE_BUNDLER_URL overrides the whole URL
// (used for local testing).

const PIMLICO_KEY = import.meta.env.VITE_PIMLICO_API_KEY || "";
const CHAIN_SLUG = import.meta.env.VITE_PIMLICO_CHAIN || "sepolia";

export const BUNDLER_URL =
  import.meta.env.VITE_BUNDLER_URL || (PIMLICO_KEY ? `https://api.pimlico.io/v2/${CHAIN_SLUG}/rpc?apikey=${PIMLICO_KEY}` : "");

export const SPONSORSHIP_POLICY_ID = import.meta.env.VITE_PIMLICO_SPONSORSHIP_POLICY_ID || "";

// Local testing only: VITE_PAYMASTER=none sends unsponsored user operations
// (the smart wallet must hold ETH).
export const USE_PAYMASTER = import.meta.env.VITE_PAYMASTER !== "none";

export const PASSKEYS_ENABLED = Boolean(BUNDLER_URL);

// Lazily load the passkey module (and viem) only when someone uses it.
let modPromise;
export function loadPasskeyModule() {
  if (!modPromise) modPromise = import("./passkey.js");
  return modPromise;
}
