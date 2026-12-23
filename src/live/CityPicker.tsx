import { useRef, useState, type KeyboardEvent } from "react";
import type { City } from "./cities";
import { rememberCity } from "./lastCity";

export interface CityChoice {
  id: City["id"];
  name: string;
  /** Whose lines it shows. */
  agencies: string;
}

/** The open city's name in the top bar. Pressing it lists every city, so there is room for more of them. */
export function CityPicker({ cities, city, onPick, onWhole }: { cities: CityChoice[]; city: City["id"]; onPick: (id: City["id"]) => void; /** What picking the open city does, if anything. */ onWhole?: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const key = (e: KeyboardEvent) => {
    if (!open && e.key !== "ArrowDown") return;
    if (e.key === "Escape") {
      setOpen(false);
      button.current?.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const all = [...box.current!.querySelectorAll("button")];
      if (!open) setOpen(true);
      else all[(all.indexOf(document.activeElement as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length].focus();
    } else return;
    // Also tells the page that this Escape is used up, so it doesn't close the open stop too.
    e.preventDefault();
  };

  const pick = (id: City["id"]) => {
    setOpen(false);
    button.current?.focus();
    rememberCity(id);
    if (id === city) onWhole?.();
    else onPick(id);
  };

  return (
    <div className="city" ref={box} onKeyDown={key} onBlur={(e) => { if (e.relatedTarget && !box.current?.contains(e.relatedTarget)) setOpen(false); }}>
      <button ref={button} type="button" className="city-name" aria-expanded={open} title="Change city" onClick={() => setOpen(!open)}>
        {cities.find((c) => c.id === city)?.name}
        <svg className="chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {/* Pressing anywhere else only closes the list. Without this it would also open whatever is under it on the map. */}
      {open && <div className="city-away" onClick={() => setOpen(false)} />}
      {open && (
        <ul className="city-list" aria-label="Cities">
          {cities.map((c) => (
            <li key={c.id}>
              <button type="button" className="row" aria-current={c.id === city || undefined} onClick={() => pick(c.id)}>
                <span className="row-main">{c.name}<small>{c.agencies}</small></span>
                {c.id === city && onWhole && <span className="row-side">See whole city</span>}
                {c.id === city && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
