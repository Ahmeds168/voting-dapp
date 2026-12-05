import { useState, useEffect, useCallback } from "react";
import { FACTORY_ADDRESS, FACTORY_V2_ADDRESS, LEGACY_POLL_ADDRESS } from "../contract-config";
import Link from "../Link";
import ChainBanner from "./ChainBanner";
import { factoryContract, factoryV2Contract, pollContract, shortAddr, formatCountdown } from "../lib";

const PAGE_SIZE = 10;

function StatusChip({ timeLeft }) {
  if (timeLeft === null) return <span className="chip">…</span>;
  return timeLeft > 0 ? (
    <span className="chip chip-open">Open · {formatCountdown(timeLeft).replace(" remaining", "")}</span>
  ) : (
    <span className="chip chip-closed">Closed</span>
  );
}

function PollRow({ poll }) {
  return (
    <li>
      <Link className="poll-item" to={`/poll/${poll.address}`}>
        <span className="poll-item-main">
          <span className="poll-item-title">{poll.title}</span>
          <span className="poll-meta mono">
            {poll.creator ? `by ${shortAddr(poll.creator)}` : "original poll"}
            {poll.createdAt ? ` · ${new Date(poll.createdAt * 1000).toLocaleDateString()}` : ""}
          </span>
        </span>
        <span>
          <StatusChip timeLeft={poll.timeLeft} />
          {poll.restricted && <span className="chip chip-list" title="Only wallets on the voter list can vote">Voter list</span>}
        </span>
      </Link>
    </li>
  );
}

async function withStatus(poll) {
  try {
    const remaining = await pollContract(poll.address).timeRemaining();
    return { ...poll, timeLeft: Number(remaining) };
  } catch {
    return { ...poll, timeLeft: null };
  }
}

function usePollPages(getFactory, enabled) {
  const [polls, setPolls] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState("");

  const loadPage = useCallback(
    async (offset) => {
      setLoading(true);
      try {
        const factory = getFactory();
        const [count, page] = await Promise.all([factory.pollCount(), factory.getPolls(offset, PAGE_SIZE)]);
        const rows = await Promise.all(
          page.map((p) =>
            withStatus({
              address: p.pollAddress,
              creator: p.creator,
              title: p.title,
              createdAt: Number(p.createdAt),
              restricted: Boolean(p.restricted),
            })
          )
        );
        setTotal(Number(count));
        setPolls((prev) => (offset === 0 ? rows : [...prev, ...rows]));
        setError("");
      } catch (err) {
        console.error(err);
        setError("Couldn't load polls. Please try again in a moment.");
      } finally {
        setLoading(false);
      }
    },
    [getFactory]
  );

  useEffect(() => {
    if (enabled) loadPage(0);
  }, [enabled, loadPage]);

  return { polls, total, loading, error, loadPage };
}

function PollSection({ data, emptyText }) {
  const { polls, total, loading, error, loadPage } = data;
  return (
    <>
      {polls.length === 0 && !loading && !error && emptyText && <p className="empty">{emptyText}</p>}
      <ul className="poll-list">
        {polls.map((p) => (
          <PollRow key={p.address} poll={p} />
        ))}
      </ul>
      {error && <p className="status status-error">{error}</p>}
      {loading && <p className="hint">Loading polls…</p>}
      {!loading && polls.length < total && (
        <button className="btn-secondary" onClick={() => loadPage(polls.length)}>
          Show older polls
        </button>
      )}
    </>
  );
}

const getV1 = () => factoryContract();
const getV2 = () => factoryV2Contract();

export default function PollList() {
  const v2 = usePollPages(getV2, Boolean(FACTORY_V2_ADDRESS));
  const v1 = usePollPages(getV1, Boolean(FACTORY_ADDRESS));
  const [legacy, setLegacy] = useState(null);

  useEffect(() => {
    if (!LEGACY_POLL_ADDRESS) return;
    let cancelled = false;
    (async () => {
      try {
        const title = await pollContract(LEGACY_POLL_ADDRESS).pollTitle();
        const row = await withStatus({ address: LEGACY_POLL_ADDRESS, title });
        if (!cancelled) setLegacy(row);
      } catch {
        /* the archive row is optional */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const hasV2 = Boolean(FACTORY_V2_ADDRESS);

  return (
    <div className="ballot-body">
      <ChainBanner />
      <p className="eyebrow">Open Ballots</p>
      <h1 className="title">All polls</h1>
      <p className="lede">
        Anyone can start a poll and share its link{hasV2 ? ", open to every wallet or limited to a voter list" : ""}. Every vote is recorded on the Sepolia test network.
      </p>

      <Link className="btn-cast btn-link" to="/create">
        Create a poll
      </Link>

      {!FACTORY_ADDRESS && !hasV2 && (
        <p className="hint">Poll creation isn&apos;t switched on yet — the factory contract hasn&apos;t been deployed.</p>
      )}

      {hasV2 && <PollSection data={v2} emptyText="No polls yet. Be the first to create one." />}

      {FACTORY_ADDRESS && (
        <>
          {hasV2 && (v1.polls.length > 0 || v1.loading) && <p className="section-title">Earlier polls</p>}
          <PollSection data={v1} emptyText={hasV2 ? "" : "No polls yet. Be the first to create one."} />
        </>
      )}

      {legacy && (
        <>
          <p className="section-title">Original poll</p>
          <ul className="poll-list">
            <PollRow poll={legacy} />
          </ul>
        </>
      )}
    </div>
  );
}
