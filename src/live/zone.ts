/** Clock times are the city's, wherever the rider's own device is. One city is open at a time. */
let zone = "America/Toronto";

export function setZone(name: string): void {
  zone = name;
}

/** A date format that follows the open city. Making one is slow, so each is kept. */
export function zoned(locale: string, options: Intl.DateTimeFormatOptions): Pick<Intl.DateTimeFormat, "format" | "formatToParts"> {
  const made = new Map<string, Intl.DateTimeFormat>();
  const now = () => {
    let f = made.get(zone);
    if (!f) made.set(zone, (f = new Intl.DateTimeFormat(locale, { ...options, timeZone: zone })));
    return f;
  };
  return { format: (at) => now().format(at), formatToParts: (at) => now().formatToParts(at) };
}
