import type { PlanMatch } from "../planning";
import { formatDistance, walkMinutes } from "../planning";
import { RouteBadge } from "./RouteBadge";

interface Props {
  match: PlanMatch;
  color: string;
  /** "trip" shows board and exit stops; "near" shows the nearest stop. */
  variant: "trip" | "near";
  active?: boolean;
  /** Show the operating agency (when results mix STM, RTL, exo...). */
  showAgency?: boolean;
  onSelect?: () => void;
}

function directionLine(match: PlanMatch): string {
  const { route, towards } = match;
  if (towards) return `Towards ${towards}`;
  return route.direction;
}

export function ResultCard({
  match,
  color,
  variant,
  active,
  showAgency = false,
  onSelect,
}: Props) {
  const { route, boardStop, exitStop, walkMeters } = match;
  const title = route.name || route.routeNumber;
  const mins = walkMinutes(walkMeters);
  const body = (
    <>
      <RouteBadge route={route} color={color} />
      <span className="result-main">
        <span className="result-top">
          <span className="result-title">{title}</span>
          <span className="result-walk">{mins} min walk</span>
        </span>
        {(directionLine(match) || (showAgency && route.agency)) && (
          <span className="result-dir">
            {directionLine(match)}
            {showAgency && route.agency
              ? `${directionLine(match) ? " · " : ""}${route.agency}`
              : ""}
          </span>
        )}
        {variant === "trip" && boardStop && exitStop && (
          <span className="result-stops">
            <span className="result-stop">
              <span className="result-stop-label result-stop-label--board">Board</span>
              <span className="result-stop-name">{boardStop.name}</span>
            </span>
            <span className="result-stop">
              <span className="result-stop-label result-stop-label--exit">Exit</span>
              <span className="result-stop-name">{exitStop.name}</span>
            </span>
          </span>
        )}
        {variant === "near" && boardStop && (
          <span className="result-stops">
            <span className="result-stop">
              <span className="result-stop-label result-stop-label--board">Stop</span>
              <span className="result-stop-name">
                {boardStop.name} · {formatDistance(walkMeters)}
              </span>
            </span>
          </span>
        )}
      </span>
    </>
  );

  if (!onSelect) {
    return <div className={`result-card${active ? " result-card--active" : ""}`}>{body}</div>;
  }
  return (
    <button
      type="button"
      className={`result-card result-card--button${active ? " result-card--active" : ""}`}
      onClick={onSelect}
      aria-label={`${route.routeNumber} ${title}, ${directionLine(match)}. Show on map`}
    >
      {body}
    </button>
  );
}
