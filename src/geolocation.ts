import type { LocateReason } from "./types";

export interface Position {
  lat: number;
  lng: number;
  /** Accuracy radius in meters. */
  accuracy: number;
}

export class LocateError extends Error {
  reason: LocateReason;
  constructor(reason: LocateReason) {
    super(reason);
    this.reason = reason;
  }
}

/** One-shot device position. Rejects with a LocateError that says why. */
export function requestPosition(): Promise<Position> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new LocateError("unsupported"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy),
        }),
      (err) => {
        const reason: LocateReason =
          err.code === err.PERMISSION_DENIED
            ? "denied"
            : err.code === err.TIMEOUT
              ? "timeout"
              : "unavailable";
        reject(new LocateError(reason));
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    );
  });
}
