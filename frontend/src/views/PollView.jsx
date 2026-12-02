import { useState, useEffect, useCallback, useRef } from "react";
import { NETWORK_NAME } from "../contract-config";
import Link from "../Link";
import { loadPasskeyModule } from "../passkey-config";
import { isMobileBrowser, metamaskAppLink, pollContract, pollV2Contract, pollVersion, loadVoterList, proofForVoter, shortAddr, formatCountdown, friendlyError } from "../lib";
import { alertEvent } from "../visitAlert.js";

export default function PollView({ address, wallet, passkey }) {
  const { account, hasWallet, wrongNetwork, connect, switchNetwork, getSigner } = wallet;
  // Who is voting: a connected MetaMask wallet, otherwise this device's passkey wallet.
  const voter = account || passkey?.address || null;
  const fingerprintReady = Boolean(passkey?.enabled && passkey.supported);
  // People with MetaMask installed see it first; fingerprint voting is one tap away.
  const [preferFingerprint, setPreferFingerprint] = useState(false);
  const showFingerprint = fingerprintReady && (!hasWallet || Boolean(passkey?.address) || preferFingerprint);

  const [poll, setPoll] = useState(null); // { title, candidates: [{ name, votes }] }
  const [creator, setCreator] = useState(null);
  const [endsAt, setEndsAt] = useState(null); // ms timestamp
  const [now, setNow] = useState(Date.now());
  const [loadError, setLoadError] = useState("");
  const [hasVoted, setHasVoted] = useState(false);
  const [selected, setSelected] = useState(null);
  const [peek, setPeek] = useState(false);
  const [status, setStatus] = useState({ kind: "idle", message: "" });
  const [copied, setCopied] = useState(false);
  const creatorFetched = useRef(false);
  const [version, setVersion] = useState(null); // 1 or 2
  const [voterList, setVoterList] = useState(null); // { voters, tree, matches } | { loading } | { error }
  const [listAttempt, setListAttempt] = useState(0);

  // Work out once whether this is a V2 poll and, if it has a voter list, load it.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const v = await pollVersion(address);
      if (cancelled) return;
      setVersion(v);
      if (v !== 2) return;
      try {
        if (!(await pollV2Contract(address).isRestricted())) return;
        if (!cancelled) setVoterList({ loading: true });
        const list = await loadVoterList(address);
        if (!cancelled) setVoterList(list);
      } catch (err) {
        console.error(err);
        if (!cancelled) setVoterList({ error: true });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [address, listAttempt]);

  const load = useCallback(async () => {
    try {
      const c = pollContract(address);
      const [title, [names, counts], remaining] = await Promise.all([
        c.pollTitle(),
        c.getAllCandidates(),
        c.timeRemaining(),
      ]);
      setPoll({ title, candidates: names.map((name, i) => ({ name, votes: Number(counts[i]) })) });
      setEndsAt(Date.now() + Number(remaining) * 1000);
      setLoadError("");

      if (!creatorFetched.current) {
        creatorFetched.current = true;
        try {
          setCreator(await c.creator());
        } catch {
          /* the original single-poll contract has no creator() */
        }
      }
      setHasVoted(voter ? await c.hasVoted(voter) : false);
    } catch (err) {
      console.error(err);
      setLoadError("Couldn't load this poll. Check the link and try again.");
    }
  }, [address, voter]);

  useEffect(() => {
    load();
    const id = setInterval(load, 8000);
    return () => clearInterval(id);
  }, [load]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  async function castVote() {
    if (selected === null) return;
    try {
      setStatus({ kind: "pending", message: "Confirm the transaction in your wallet…" });
      const signer = await getSigner();
      let tx;
      if (version === 2) {
        const proof = voterList?.tree ? proofForVoter(voterList.tree, account) || [] : [];
        tx = await pollV2Contract(address, signer).vote(selected, proof);
      } else {
        tx = await pollContract(address, signer).vote(selected);
      }
      setStatus({ kind: "pending", message: "Waiting for the transaction to be confirmed…" });
      await tx.wait();
      alertEvent("Vote cast", `"${poll?.title || address}" · with MetaMask`);
      setStatus({ kind: "success", message: "Your vote is on-chain." });
      setHasVoted(true);
      await load();
    } catch (err) {
      console.error(err);
      setStatus({ kind: "error", message: friendlyError(err) });
    }
  }

  async function castWithPasskey() {
    if (selected === null) return;
    try {
      setStatus({ kind: "pending", message: passkey.credential ? "Preparing your vote…" : "Creating your voting passkey…" });
      let cred = passkey.credential;
      if (!cred) {
        cred = await passkey.create();
        if (!cred) {
          setStatus({ kind: "idle", message: "" });
          return;
        }
      }
      const mod = await loadPasskeyModule();
      const voterAddr = await mod.passkeyAddress(cred);
      let proof = [];
      if (version === 2 && voterList?.tree) {
        proof = proofForVoter(voterList.tree, voterAddr);
        if (proof === null) {
          setStatus({ kind: "error", message: "Your voting address isn't on this poll's voter list. Send it to the organiser from your Voter card." });
          return;
        }
      }
      await mod.voteWithPasskey({
        credential: cred,
        pollAddress: address,
        version,
        candidateIndex: selected,
        proof,
        onStatus: (message) => setStatus({ kind: "pending", message }),
      });
      alertEvent("Vote cast", `"${poll?.title || address}" · with fingerprint`);
      setStatus({ kind: "success", message: "Your vote is on-chain." });
      setHasVoted(true);
      await load();
    } catch (err) {
      console.error(err);
      const mod = await loadPasskeyModule();
      setStatus({ kind: "error", message: mod.passkeyErrorMessage(err) });
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link:", window.location.href);
    }
  }

  if (loadError && !poll) {
    return (
      <div className="ballot-body">
        <p className="status status-error">{loadError}</p>
        <Link className="btn-secondary btn-link" to="/">
          ← All polls
        </Link>
      </div>
    );
  }

  const timeLeft = endsAt === null ? null : Math.max(0, Math.floor((endsAt - now) / 1000));
  const votingOpen = timeLeft !== null && timeLeft > 0;
  const candidates = poll?.candidates ?? [];
  const totalVotes = candidates.reduce((sum, c) => sum + c.votes, 0);
  const showResults = hasVoted || !votingOpen || peek;
  const topVotes = Math.max(0, ...candidates.map((c) => c.votes));
  const restricted = Boolean(voterList);
  const listReady = Boolean(voterList?.tree) && voterList.matches;
  const onList = listReady && voter ? proofForVoter(voterList.tree, voter) !== null : null;
  // Wait until we know the poll version; for voter-list polls only listed wallets may pick.
  const canPick = votingOpen && !hasVoted && version !== null && (!restricted || (listReady && (onList || !voter)));
  const blockedByList = votingOpen && !hasVoted && restricted && voter && listReady && !onList;
  const pending = status.kind === "pending";

  return (
    <div className="ballot-body">
      <p className="eyebrow">Official Ballot</p>
      <h1 className="title">{poll ? poll.title : "—"}</h1>
      <p className={`countdown ${votingOpen ? "" : "closed"}`}>
        {timeLeft === null ? "Loading…" : formatCountdown(timeLeft)}
        {creator ? ` · by ${shortAddr(creator)}` : ""}
      </p>

      {restricted && (
        <p
          className={`eligibility ${voterList.loading ? "" : voterList.error || voterList.matches === false || blockedByList ? "eligibility-no" : onList ? "eligibility-yes" : ""}`}
          role="status"
        >
          {voterList.loading
            ? "Loading the voter list…"
            : voterList.error
            ? <>
                This poll has a voter list, but it couldn&apos;t be loaded from the network.{" "}
                <button className="link-btn" onClick={() => setListAttempt((n) => n + 1)}>
                  Try again
                </button>
              </>
            : !voterList.matches
              ? "The published voter list doesn't match the one this poll enforces, so voting here isn't possible."
              : !voter
                ? `Only the ${voterList.voters.length} address${voterList.voters.length === 1 ? "" : "es"} on the voter list can vote. ${fingerprintReady ? "Use your Voter card or connect a wallet to check yours." : "Connect to check yours."}`
                : onList
                  ? `✓ ${account ? "Your wallet" : "Your voting address"} is on the voter list (${voterList.voters.length} can vote).`
                  : `${account ? "This wallet" : "Your voting address"} (${shortAddr(voter)}) isn't on the voter list, so it can't vote. You can still see the results.`}
        </p>
      )}

      <ul className="candidate-list">
        {candidates.map((c, i) => (
          <li key={i}>
            <button
              className="candidate-row"
              data-selected={selected === i}
              data-disabled={!canPick}
              disabled={!canPick}
              onClick={() => setSelected(i)}
            >
              <span className="bubble" data-filled={selected === i} />
              <span className="candidate-name">{c.name}</span>
              {showResults && (
                <span className="candidate-votes mono">
                  {c.votes} vote{c.votes === 1 ? "" : "s"}
                </span>
              )}
            </button>
            {showResults && totalVotes > 0 && (
              <div className="bar-track">
                <div
                  className="bar-fill"
                  data-leader={c.votes === topVotes && topVotes > 0}
                  style={{ width: `${(c.votes / totalVotes) * 100}%` }}
                />
              </div>
            )}
          </li>
        ))}
      </ul>

      {canPick &&
        (account ? (
          wrongNetwork ? (
            <button className="btn-cast" onClick={switchNetwork}>
              Switch to {NETWORK_NAME}
            </button>
          ) : (
            <button className="btn-cast" disabled={selected === null || pending} onClick={castVote}>
              {pending ? "Casting…" : "Cast Vote"}
            </button>
          )
        ) : showFingerprint ? (
          restricted && !passkey.address ? (
            <>
              <Link className="btn-cast btn-link" to="/my-address">
                Get my voting address
              </Link>
              <p className="hint">
                This poll has a voter list. Create your fingerprint Voter card, then send its address to the organiser.
              </p>
              {hasWallet && (
                <button className="link-btn btn-alt" onClick={connect}>
                  Use MetaMask instead
                </button>
              )}
            </>
          ) : (
            <>
              <button className="btn-cast" disabled={selected === null || pending} onClick={castWithPasskey}>
                {pending ? "Voting…" : "Vote with fingerprint"}
              </button>
              <p className="voting-as">
                {passkey.address
                  ? `Voting as 🔑 ${shortAddr(passkey.address)} · no wallet or fees needed`
                  : "First time? Your phone will create a voting passkey. No wallet app or crypto needed."}
              </p>
              {hasWallet ? (
                <button className="link-btn btn-alt" onClick={connect}>
                  Use MetaMask instead
                </button>
              ) : isMobileBrowser() ? (
                <a className="link-btn btn-alt" href={metamaskAppLink()}>
                  Use the MetaMask app instead
                </a>
              ) : null}
            </>
          )
        ) : !hasWallet && isMobileBrowser() ? (
          <>
            <a className="btn-cast btn-link" href={metamaskAppLink()}>
              Open in MetaMask app to vote
            </a>
            <p className="hint">Opens this poll inside the MetaMask app, where you can connect and vote.</p>
          </>
        ) : (
          <>
            <button className="btn-cast" onClick={connect}>
              {hasWallet ? "Connect wallet to vote" : "Wallet needed to vote"}
            </button>
            {fingerprintReady && (
              <button className="link-btn btn-alt" onClick={() => setPreferFingerprint(true)}>
                Vote with fingerprint instead
              </button>
            )}
          </>
        ))}

      {passkey?.error && !account && <p className="status status-error">{passkey.error}</p>}

      {(canPick || blockedByList) && !showResults && (
        <button className="link-btn peek" onClick={() => setPeek(true)}>
          View results without voting
        </button>
      )}

      {hasVoted && (
        <div className="stamp" aria-hidden="true">
          <span>
            Vote
            <br />
            Recorded
          </span>
        </div>
      )}

      {status.message && <p className={`status status-${status.kind}`}>{status.message}</p>}

      <div className="poll-actions">
        <Link className="link-btn" to="/">
          ← All polls
        </Link>
        <button className="link-btn" onClick={copyLink}>
          {copied ? "Link copied" : "Copy link to share"}
        </button>
      </div>

      <p className="poll-total mono">
        {totalVotes} total vote{totalVotes === 1 ? "" : "s"} cast
      </p>
    </div>
  );
}
