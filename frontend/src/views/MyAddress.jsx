import { useState } from "react";
import Link from "../Link";

export default function MyAddress({ passkey }) {
  const { enabled, supported, address, busy, error, create, restore, forget } = passkey;
  const [copied, setCopied] = useState(false);
  const [confirmForget, setConfirmForget] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy your voting address:", address);
    }
  }

  async function share() {
    try {
      await navigator.share({ text: `My voting address: ${address}` });
    } catch {
      /* cancelled */
    }
  }

  return (
    <div className="ballot-body">
      <p className="eyebrow">Voter Card</p>
      <h1 className="title">Your voting address</h1>

      {!enabled ? (
        <p className="status status-error">Fingerprint voting isn&apos;t switched on for this site yet.</p>
      ) : !supported ? (
        <p className="status status-error">
          This browser doesn&apos;t support passkeys. Open this page in Chrome on Android or Safari on iPhone.
        </p>
      ) : address ? (
        <>
          <p className="lede">
            This is the address you vote with when you use your fingerprint. If a poll has a voter list, send this
            address to the organiser so they can add you.
          </p>
          <div className="address-card mono" aria-label="Your voting address">
            {address}
          </div>
          <div className="preset-row">
            <button className="btn-secondary" onClick={copy}>
              {copied ? "Copied" : "Copy address"}
            </button>
            {typeof navigator !== "undefined" && navigator.share && (
              <button className="btn-secondary" onClick={share}>
                Share
              </button>
            )}
          </div>
          <p className="hint hint-info">
            Your passkey is stored on this phone and unlocked with your fingerprint, face or screen-lock PIN. Nobody
            else can vote with it. No wallet app or crypto is needed; vote fees are covered for you.
          </p>
          <Link className="btn-cast btn-link" to="/">
            See polls
          </Link>
          <div className="poll-actions">
            {!confirmForget ? (
              <button className="link-btn" onClick={() => setConfirmForget(true)}>
                Remove from this browser
              </button>
            ) : (
              <span className="hint hint-left">
                This only removes it from this browser; the passkey stays on your phone and you can bring it back
                with &quot;I already have a voting passkey&quot;.{" "}
                <button className="link-btn" onClick={forget}>
                  Remove
                </button>{" "}
                <button className="link-btn" onClick={() => setConfirmForget(false)}>
                  Keep
                </button>
              </span>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="lede">
            Vote with your fingerprint instead of a crypto wallet. Your phone creates a passkey, a secret key locked
            inside it that only your fingerprint (or face or PIN) can unlock, and that gives you a voting address.
          </p>
          <button className="btn-cast" onClick={create} disabled={busy}>
            {busy ? "Waiting for your fingerprint…" : "Create my voting passkey"}
          </button>
          <button className="link-btn peek" onClick={restore} disabled={busy}>
            I already have a voting passkey (new phone or browser)
          </button>
          <p className="hint">One touch of your fingerprint. No wallet app, no crypto, no fees.</p>
        </>
      )}

      {error && <p className="status status-error">{error}</p>}
    </div>
  );
}
