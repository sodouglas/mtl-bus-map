/** Which real vehicle runs where, and the pieces it is drawn from. */
import type { BufferGeometry } from "three";
import { bus } from "./buses";
import { azur, mr73 } from "./metro";
import { rocket, t1 } from "./subway";
import { citadis, freedom, outlook } from "./trams";

/** Each piece is one car, or one section of a tram. Built the first time it is needed. */
const PIECES = {
  "rocket-cab": () => rocket(true),
  "rocket-middle": () => rocket(false),
  t1,
  "azur-cab": () => azur(true),
  "azur-middle": () => azur(false),
  "mr73-cab": () => mr73(true),
  "mr73-middle": () => mr73(false),
  "outlook-cab": () => outlook(true),
  "outlook-middle": () => outlook(false),
  "freedom-cab": () => freedom(true),
  "freedom-middle": () => freedom(false),
  "citadis-cab": () => citadis(true),
  "citadis-middle": () => citadis(false),
  "ttc-bus": () => bus("ttc"),
  "stm-bus": () => bus("stm"),
} satisfies Record<string, () => BufferGeometry>;

export type Piece = keyof typeof PIECES;
export type Vehicle = "rocket" | "t1" | "azur" | "mr73" | "outlook" | "freedom" | "citadis" | "ttc-bus" | "stm-bus";

export const pieceGeometry = (piece: Piece): BufferGeometry => PIECES[piece]();

/** Cars in one unit, where a unit has a cab at both ends and trains can be several units long. */
const UNIT: Partial<Record<Vehicle, number>> = { t1: 2, mr73: 3, freedom: 5 };

/** The piece at a place in the train, front to back, and whether it faces backwards. */
export function pieceAt(vehicle: Vehicle, i: number, cars: number): { piece: Piece; back: boolean } {
  if (vehicle === "ttc-bus" || vehicle === "stm-bus") return { piece: vehicle, back: false };
  const unit = UNIT[vehicle] ?? cars;
  const [first, last] = [i % unit === 0, i % unit === unit - 1];
  if (vehicle === "t1") return { piece: "t1", back: last };
  return { piece: `${vehicle}-${first || last ? "cab" : "middle"}`, back: last };
}
