// Address of the original PollFactory (open polls only). It stays live so
// every poll created with it remains listed and readable.
// A VITE_FACTORY_ADDRESS env var, if present, overrides this default.
const DEPLOYED_FACTORY_ADDRESS = "0x046da67C7A68582C56F980280e4ac9dB11748083";
export const FACTORY_ADDRESS = import.meta.env.VITE_FACTORY_ADDRESS || DEPLOYED_FACTORY_ADDRESS;

// PollFactoryV2 adds polls limited to a voter list (set after running
// scripts/deployFactoryV2.js). While empty, the site creates polls with the
// original factory and the voter-list option is hidden.
// A VITE_FACTORY_V2_ADDRESS env var, if present, overrides this default.
const DEPLOYED_FACTORY_V2_ADDRESS = "0xBAa38D076299fca3ECfD409FD65209764628Ee58";
export const FACTORY_V2_ADDRESS = import.meta.env.VITE_FACTORY_V2_ADDRESS || DEPLOYED_FACTORY_V2_ADDRESS;

// The original single-poll contract ("Best Language 2026"). Its voting window
// has closed, but it stays readable on-chain, so it is listed as an archive.
export const LEGACY_POLL_ADDRESS = import.meta.env.VITE_LEGACY_POLL_ADDRESS ?? "0xED356DBd900e554658ab43E08a6f288406d5288f";

// Sepolia testnet. Update all of these together if you deploy elsewhere.
// The VITE_* overrides exist for local testing against a Hardhat node.
export const EXPECTED_CHAIN_ID = Number(import.meta.env.VITE_CHAIN_ID || 11155111);
export const EXPECTED_CHAIN_ID_HEX = "0x" + EXPECTED_CHAIN_ID.toString(16);
export const NETWORK_NAME = import.meta.env.VITE_NETWORK_NAME || "Sepolia";
export const EXPLORER_URL = "https://sepolia.etherscan.io";

// Public, no-API-key RPC used for read-only calls so polls are visible to
// anyone visiting the page, even without a wallet installed.
export const PUBLIC_RPC_URL = import.meta.env.VITE_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";

// Largest voter list PollFactoryV2 accepts in one poll (MAX_VOTERS in the contract)
export const MAX_VOTERS = 2000;
