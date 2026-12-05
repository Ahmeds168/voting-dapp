import { useEffect, useRef, useState } from "react";

// A small illustration of how a vote ends up on-chain: a ballot slip drops
// into the open block, a full block is sealed with a hash, and the chain
// moves on. The data is made up; it only shows the idea.

const VOTES_PER_BLOCK = 3;
const CHOICES = ["A", "B", "C"];
const START = 1041;

const hex = (n) => Array.from({ length: n }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
const shortHash = () => `0x${hex(4)}…${hex(4)}`;
const wallet = () => `0x${hex(2)}…${hex(2)}`;
const pick = (list) => list[Math.floor(Math.random() * list.length)];

function sealedBlock(n, prev) {
  return {
    n,
    votes: Array.from({ length: VOTES_PER_BLOCK }, () => pick(CHOICES)),
    hash: shortHash(),
    prev,
    sealed: true,
  };
}

function initialChain() {
  const a = sealedBlock(START, shortHash());
  const b = sealedBlock(START + 1, a.hash);
  const c = sealedBlock(START + 2, b.hash);
  const open = { n: START + 3, votes: [pick(CHOICES)], hash: "", prev: c.hash, sealed: false };
  return [a, b, c, open];
}

const prefersStill = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function Block({ block, justSealed }) {
  const empty = VOTES_PER_BLOCK - block.votes.length;
  return (
    <div className={`cb-block${block.sealed ? " is-sealed" : ""}${justSealed ? " just-sealed" : ""}`}>
      <span className="cb-block-no">Block #{block.n.toLocaleString("en-US")}</span>
      <span className="cb-votes">
        {block.votes.map((c, i) => (
          <span className="cb-vote" key={i}>
            ✓<small>{c}</small>
          </span>
        ))}
        {Array.from({ length: empty }, (_, i) => (
          <span className="cb-vote cb-vote--empty" key={`e${i}`} />
        ))}
      </span>
      <span className="cb-hash">{block.sealed ? block.hash : "adding votes…"}</span>
      <span className="cb-prev">prev {block.prev}</span>
      {block.sealed && (
        <span className="cb-seal" aria-hidden="true">
          ✓
        </span>
      )}
    </div>
  );
}

export default function ChainBanner() {
  const boxRef = useRef(null);
  const [chain, setChain] = useState(initialChain);
  const [base, setBase] = useState(START); // block number shown in the first slot
  const [slots, setSlots] = useState(3); // how many blocks fit across
  const [pad, setPad] = useState(12); // left space that centres the blocks
  const [ballot, setBallot] = useState(null);
  const [justSealed, setJustSealed] = useState(null);
  const [still] = useState(prefersStill);

  // How many blocks fit decides which slot the open block sits in.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const measure = () => {
      const bw = parseFloat(getComputedStyle(el).getPropertyValue("--bw")) || 150;
      const n = Math.max(2, Math.floor((el.clientWidth - 24) / bw));
      setSlots(n);
      setPad(Math.max(12, (el.clientWidth - n * bw + 26) / 2));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the open block in the last visible slot.
  useEffect(() => {
    const open = chain[chain.length - 1];
    setBase(open.n - (slots - 1));
  }, [slots, chain]);

  // The loop: ballot flies in, lands, block fills, seals, chain moves on.
  useEffect(() => {
    if (still) return undefined;
    let timers = [];
    let visible = true;
    let running = false;
    const later = (ms, fn) => timers.push(setTimeout(fn, ms));

    const step = () => {
      if (!visible) {
        running = false;
        return;
      }
      running = true;
      const id = Date.now();
      setBallot({ id, choice: pick(CHOICES), voter: wallet() });
      later(1500, () => {
        setBallot(null);
        let filled = false;
        setChain((prev) => {
          const next = prev.slice();
          const open = { ...next[next.length - 1] };
          open.votes = [...open.votes, pick(CHOICES)];
          filled = open.votes.length >= VOTES_PER_BLOCK;
          next[next.length - 1] = open;
          return next;
        });
        later(450, () => {
          if (!filled) {
            later(500, step);
            return;
          }
          // Seal the block with its hash.
          let sealedN = 0;
          setChain((prev) => {
            const next = prev.slice();
            const open = { ...next[next.length - 1], sealed: true, hash: shortHash() };
            sealedN = open.n;
            next[next.length - 1] = open;
            return next;
          });
          setJustSealed(sealedN);
          // Open a new block; the track slides one slot left.
          later(1300, () => {
            setChain((prev) => {
              const last = prev[prev.length - 1];
              const next = [...prev, { n: last.n + 1, votes: [], hash: "", prev: last.hash, sealed: false }];
              return next.slice(-8);
            });
            later(900, () => {
              setJustSealed(null);
              step();
            });
          });
        });
      });
    };

    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting && !document.hidden;
      if (visible && !running) step();
    });
    if (boxRef.current) io.observe(boxRef.current);
    const onVis = () => {
      visible = !document.hidden;
      if (visible && !running) step();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      timers.forEach(clearTimeout);
      timers = [];
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [still]);

  return (
    <figure className="chain-banner" ref={boxRef} style={{ "--open-slot": slots - 1, "--pad": `${pad}px` }}>
      <div className="cb-stage" aria-hidden="true">
        <div className="cb-track" style={{ transform: `translateX(calc(var(--bw) * ${START - base}))` }}>
          {chain.map((b) => (
            <div className="cb-slot" key={b.n} style={{ left: `calc(var(--bw) * ${b.n - START})` }}>
              {b.n !== chain[0].n && <span className="cb-link" />}
              <Block block={b} justSealed={justSealed === b.n} />
            </div>
          ))}
        </div>
        {ballot && (
          <div className="cb-ballot" key={ballot.id}>
            <span className="cb-ballot-head">BALLOT</span>
            <span className="cb-ballot-choice">
              <span className="cb-box">✓</span> Choice {ballot.choice}
            </span>
            <span className="cb-ballot-voter">{ballot.voter}</span>
          </div>
        )}
      </div>
      <figcaption className="cb-caption">
        Each vote goes into a block. A full block is sealed with a hash and linked to the one before it, so no
        vote can be changed later.
      </figcaption>
    </figure>
  );
}
