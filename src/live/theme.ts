import { useCallback, useEffect, useState } from "react";

export type Theme = "light" | "dark";

/** index.html reads this too, to set the first theme before anything is painted. */
const KEY = "routely-theme";
const light = matchMedia("(prefers-color-scheme: light)");
const device = (): Theme => (light.matches ? "light" : "dark");

function saved(): Theme | null {
  try {
    const t = localStorage.getItem(KEY);
    return t === "light" || t === "dark" ? t : null;
  } catch {
    return null; /* private mode */
  }
}

/** Follows the device until the rider switches. Switching back to what the device uses follows it again. */
export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => saved() ?? device());

  useEffect(() => {
    const change = () => setTheme(saved() ?? device());
    light.addEventListener("change", change);
    return () => light.removeEventListener("change", change);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "light" ? "#ffffff" : "#1c1c1c");
  }, [theme]);

  const toggle = useCallback(() => {
    const next: Theme = theme === "light" ? "dark" : "light";
    try {
      if (next === device()) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, next);
    } catch {
      /* private mode: it lasts until the page closes */
    }
    setTheme(next);
  }, [theme]);

  return [theme, toggle];
}
