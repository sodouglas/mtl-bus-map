import { useEffect, useState } from "react";

/** On the map in every view, so finding yourself never means going back to the city first. */
export function LocateButton({ locate }: { locate: (show: boolean) => Promise<string | null> }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!message) return;
    const id = setTimeout(() => setMessage(null), 6000);
    return () => clearTimeout(id);
  }, [message]);

  const find = async () => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setMessage(await locate(true));
    setBusy(false);
  };

  return (
    <div className="locate">
      <p role="status">{message}</p>
      <button type="button" onClick={() => void find()} aria-label="Get my location" title="Get my location" aria-busy={busy}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <circle cx="12" cy="12" r="6.5" />
          <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
          <path d="M12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22" />
        </svg>
      </button>
    </div>
  );
}
