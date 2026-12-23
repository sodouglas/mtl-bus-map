interface Props {
  onConfirm: () => void;
  onCancel: () => void;
}

/** Phones: the map moves under a fixed pin. Its tip is the middle of the map. */
export function MapCenterPin({ onConfirm, onCancel }: Props) {
  return (
    <div className="centre-pin">
      <svg width="28" height="36" viewBox="0 0 28 36" aria-hidden>
        <path d="M14 0C6.268 0 0 6.268 0 14c0 9.333 14 22 14 22s14-12.667 14-22C28 6.268 21.732 0 14 0z" fill="#3A86FF" />
        <circle cx="14" cy="14" r="5" fill="white" />
      </svg>
      <div className="actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button type="button" className="main" onClick={onConfirm}>Confirm</button>
      </div>
    </div>
  );
}
