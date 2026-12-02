import { useState, useEffect, useCallback } from "react";
import { PASSKEYS_ENABLED, loadPasskeyModule } from "./passkey-config";
import { alertEvent } from "./visitAlert.js";

const STORAGE_KEY = "voting-passkey-v1";

function hasStoredPasskey() {
  try {
    return Boolean(localStorage.getItem(STORAGE_KEY));
  } catch {
    return false;
  }
}

/**
 * The voter's passkey (fingerprint) identity on this device.
 * address is the smart-wallet address that votes with this passkey.
 */
export function usePasskey() {
  const [credential, setCredential] = useState(null);
  const [address, setAddress] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const supported = typeof window !== "undefined" && Boolean(window.PublicKeyCredential);

  const adopt = useCallback(async (mod, cred) => {
    setCredential(cred);
    setAddress(cred ? await mod.passkeyAddress(cred) : null);
  }, []);

  // Restore a passkey saved on this device earlier.
  useEffect(() => {
    if (!PASSKEYS_ENABLED || !hasStoredPasskey()) return;
    let cancelled = false;
    (async () => {
      try {
        const mod = await loadPasskeyModule();
        const cred = mod.loadCredential();
        if (cred && !cancelled) await adopt(mod, cred);
      } catch (err) {
        console.error(err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [adopt]);

  const run = useCallback(
    async (fn) => {
      setBusy(true);
      setError("");
      try {
        const mod = await loadPasskeyModule();
        const cred = await fn(mod);
        await adopt(mod, cred);
        return cred;
      } catch (err) {
        console.error(err);
        const mod = await loadPasskeyModule();
        setError(mod.passkeyErrorMessage(err));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [adopt]
  );

  const create = useCallback(async () => {
    const cred = await run((mod) => mod.createPasskey());
    if (cred) alertEvent("Created a Voter card", "New fingerprint passkey");
    return cred;
  }, [run]);
  const restore = useCallback(async () => {
    const cred = await run((mod) => mod.restorePasskey());
    if (cred) alertEvent("Restored a Voter card");
    return cred;
  }, [run]);
  const forget = useCallback(async () => {
    const mod = await loadPasskeyModule();
    mod.forgetCredential();
    setCredential(null);
    setAddress(null);
  }, []);

  return { enabled: PASSKEYS_ENABLED, supported, credential, address, busy, error, setError, create, restore, forget };
}
