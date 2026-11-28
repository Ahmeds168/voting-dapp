# On-Chain Voting dApp

A minimal voting/poll dApp: a Solidity contract (Hardhat) + a React frontend (Vite + ethers.js) styled like an official paper ballot.

**Live:** https://onchain-voting-dapp.vercel.app
**Contract (Sepolia):** [0xED356DBd900e554658ab43E08a6f288406d5288f](https://sepolia.etherscan.io/address/0xED356DBd900e554658ab43E08a6f288406d5288f)


## Poll factory (anyone can create a poll)

`PollFactory.sol` deploys a fresh `Poll` contract each time someone calls `createPoll(title, options, durationInSeconds)` and keeps a list of every poll, so the frontend can show all of them. The app has three views: all polls (`#/`), create a poll (`#/create`), and a single poll (`#/poll/<address>`, shareable).

To switch it on (needs your wallet, so run it locally):

```bash
npx hardhat run scripts/deployFactory.js --network sepolia
```

Then set `DEPLOYED_FACTORY_ADDRESS` in `frontend/src/contract-config.js` (or `VITE_FACTORY_ADDRESS` in Vercel) to the printed address and deploy the frontend. The original poll contract stays readable and is listed as the "Original poll".

Limits enforced on-chain: 2–20 options, titles up to 200 bytes, option names up to 100 bytes, voting windows from 1 minute to 365 days. One vote per wallet address.

## Structure

```
voting-dapp/
├── contracts/
│   ├── Voting.sol             # original single-poll contract (deployed, closed)
│   ├── Poll.sol               # one poll, created by the factory
│   └── PollFactory.sol        # creates and lists polls
├── test/                      # Hardhat tests (Voting + PollFactory)
├── scripts/
│   ├── deploy.js              # deploys the original single poll
│   └── deployFactory.js       # deploys the PollFactory
├── hardhat.config.js
├── .env.example                # rename to .env, fill in your RPC URL + key
└── frontend/                  # React app (hash-routed: list, create, poll view)
    ├── src/App.jsx, views/    # PollList, CreatePoll, PollView
    ├── src/contract-config.js # factory address, chain settings, public RPC
    └── .env.example
```

## 1. Deploy the contract (you run this locally)

This step needs a wallet private key, so it has to run on your machine — not something to hand to an AI assistant.

```bash
cd voting-dapp
npm install
cp .env.example .env
```

Fill in `.env`:
- `SEPOLIA_RPC_URL` — free from [Alchemy](https://www.alchemy.com/) or [Infura](https://www.infura.io/) (create an app on the Sepolia network)
- `PRIVATE_KEY` — export from MetaMask (Account details → Show private key). **Use a throwaway/test wallet, never one holding real funds.**

Get free Sepolia test ETH from a faucet like https://sepoliafaucet.com (you need a tiny amount to pay gas).

Edit `scripts/deploy.js` to set your poll title, candidates, and voting duration. Then:

```bash
npx hardhat test              # run the test suite locally first
npx hardhat run scripts/deploy.js --network sepolia
```

Copy the deployed contract address that gets printed.

## 2. Configure and deploy the frontend

```bash
cd frontend
npm install
cp .env.example .env
```

Paste the contract address into `frontend/.env` as `VITE_CONTRACT_ADDRESS`.

```bash
npm run dev      # local preview at localhost:5173
```

Then deploy to Vercel the same way as your other projects (push to GitHub → import in Vercel → add `VITE_CONTRACT_ADDRESS` as an environment variable in the Vercel dashboard → deploy).

## Voter lists and fingerprint voting

**Voter lists (PollFactoryV2).** A poll can be limited to a list of wallet addresses. The poll stores only the list's Merkle root; the full list is published in the factory's `VoterList` event so every voter's browser can rebuild the tree, check it matches the root and send a Merkle proof with the vote. Each listed address votes once.

**Fingerprint voting (passkeys).** Voters can vote without MetaMask or ETH:

- The phone creates a passkey (a P-256 key locked in its secure chip, unlocked by fingerprint, face or PIN).
- The passkey owns a [Coinbase Smart Wallet](https://github.com/coinbase/smart-wallet) (ERC-4337). Its address is the voter's "voting address", shown on the **Voter card** page (`/my-address`) so members can send it to the poll organiser.
- A vote is a user operation signed by the passkey; Pimlico's bundler submits it and Pimlico's paymaster pays the gas.
- "I already have a voting passkey" recovers the passkey's public key from two signatures, so a synced passkey works on a new phone or browser.

To switch it on, create a free [Pimlico](https://dashboard.pimlico.io) API key and set it in Vercel:

```
VITE_PIMLICO_API_KEY=pim_...
# optional: limits created in the Pimlico dashboard
VITE_PIMLICO_SPONSORSHIP_POLICY_ID=sp_...
```

The key is visible in the browser, so restrict it to your site's domain in the Pimlico dashboard. Passkeys are tied to the domain they were created on: a passkey made on a preview URL won't work on the production domain.

## How it works

- One vote per wallet address (`hasVoted` mapping on-chain).
- Voting has a time window (`votingStart` → `votingEnd`); the UI shows a live countdown and disables voting once it closes.
- Vote counts and candidate names are read live from the contract (`getAllCandidates`), refreshed every 8 seconds.
- The frontend needs MetaMask (or another injected wallet) to sign the vote transaction; reading poll data also uses the wallet's provider.

## Notes

- This is a learning/demo project on a testnet — not audited, not for production/mainnet use with real funds.
- Anyone can see how everyone voted (voting is public on-chain), since Ethereum has no built-in privacy. That's normal for a simple on-chain poll — just worth knowing.
