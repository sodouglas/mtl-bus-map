import { WALK_PRESETS, walkMinutes } from "../planning";

interface Props {
  originRadius: number;
  destinationRadius: number;
  hasDestination: boolean;
  separate: boolean;
  onSeparateChange: (separate: boolean) => void;
  onOriginChange: (radius: number) => void;
  onDestinationChange: (radius: number) => void;
  /** One-line summary with a Change link instead of the full chips. */
  compact?: boolean;
  onExpand?: () => void;
}

function Chips({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (radius: number) => void;
}) {
  return (
    <div className="walk-chips" role="radiogroup" aria-label={label}>
      {WALK_PRESETS.map((m) => {
        const on = m === value;
        return (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={on}
            className={`walk-chip${on ? " walk-chip--on" : ""}`}
            onClick={() => onChange(m)}
          >
            <span className="walk-chip-m">{m} m</span>
            <span className="walk-chip-min">~{walkMinutes(m)} min</span>
          </button>
        );
      })}
    </div>
  );
}

export function WalkDistance({
  originRadius,
  destinationRadius,
  hasDestination,
  separate,
  onSeparateChange,
  onOriginChange,
  onDestinationChange,
  compact = false,
  onExpand,
}: Props) {
  if (compact) {
    const summary =
      separate && originRadius !== destinationRadius
        ? `${originRadius} m / ${destinationRadius} m`
        : `${originRadius} m`;
    return (
      <div className="walk walk--compact">
        <span className="walk-label walk-label--quiet">Longest walk I accept</span>
        <button type="button" className="link-btn" onClick={onExpand}>
          {summary} · Change
        </button>
      </div>
    );
  }

  const canSeparate = hasDestination;
  const showSeparate = separate && canSeparate;

  function setBoth(m: number) {
    onOriginChange(m);
    onDestinationChange(m);
  }

  return (
    <div className="walk">
      <div className="walk-head">
        <span className="walk-label">Longest walk I accept</span>
        {canSeparate && (
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              if (separate) setBoth(originRadius);
              onSeparateChange(!separate);
            }}
          >
            {separate ? "Use one distance" : "Set each end separately"}
          </button>
        )}
      </div>
      {showSeparate ? (
        <>
          <span className="walk-sub">At the start point</span>
          <Chips label="Longest walk at the start point" value={originRadius} onChange={onOriginChange} />
          <span className="walk-sub">At the destination</span>
          <Chips
            label="Longest walk at the destination"
            value={destinationRadius}
            onChange={onDestinationChange}
          />
        </>
      ) : (
        <Chips label="Longest walk I accept" value={originRadius} onChange={setBoth} />
      )}
      <p className="walk-note">Minutes assume a normal walking pace.</p>
    </div>
  );
}
