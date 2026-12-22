import { useEffect, useRef, useState } from "react";
import type { WelcomeSlide } from "../welcomeSlides";
import "./WelcomeModal.css";

interface Props {
  /** At least one slide. Image paths are relative to the Vite base URL. */
  slides: WelcomeSlide[];
  onDismiss: () => void;
  /** Small print under every slide. */
  note?: string;
}

const MOBILE_QUERY = "(max-width: 767px)";

function assetUrl(path: string): string {
  const base = import.meta.env.BASE_URL.replace(/\/?$/, "/");
  return `${base}${path.replace(/^\/+/, "")}`;
}

export function WelcomeModal({ slides, onDismiss, note }: Props) {
  const [step, setStep] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const count = slides.length;

  // Move focus into the dialog on open; give it back to the opener on close.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    primaryRef.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  // "Back" unmounts on the first slide; don't let focus fall out with it.
  useEffect(() => {
    if (!panelRef.current?.contains(document.activeElement)) {
      primaryRef.current?.focus();
    }
  }, [step]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const panel = panelRef.current;
      if (!panel) return;
      if (e.key === "Escape") {
        onDismiss();
      } else if (e.key === "ArrowRight") {
        setStep((s) => Math.min(s + 1, count - 1));
      } else if (e.key === "ArrowLeft") {
        setStep((s) => Math.max(s - 1, 0));
      } else if (e.key === "Tab") {
        const items = panel.querySelectorAll<HTMLElement>("button");
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        const inside = active !== panel && panel.contains(active);
        if (e.shiftKey && (!inside || active === first)) last.focus();
        else if (!e.shiftKey && (!inside || active === last)) first.focus();
        else return;
      } else {
        return;
      }
      // Keep the page behind (map pan, pin mode) from reacting to the same key.
      e.preventDefault();
      e.stopPropagation();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onDismiss, count]);

  const slide = slides[Math.min(step, count - 1)];
  const isFirst = step === 0;
  const isLast = step >= count - 1;
  const { image } = slide;

  return (
    <div className="welcome-modal">
      <div className="welcome-modal__backdrop" aria-hidden />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-modal-title"
        aria-describedby="welcome-modal-body"
        tabIndex={-1}
        className="welcome-modal__panel"
      >
        <div className="welcome-modal__progress" aria-hidden>
          {slides.map((s, i) => (
            <span
              key={s.id}
              className={`welcome-modal__dot${i === step ? " welcome-modal__dot--active" : ""}`}
            />
          ))}
        </div>

        <picture className="welcome-modal__media">
          <source media={MOBILE_QUERY} srcSet={assetUrl(image.mobile)} />
          <img
            src={assetUrl(image.desktop)}
            alt={image.alt}
            width={image.width}
            height={image.height}
            className="welcome-modal__img"
          />
        </picture>

        <div className="welcome-modal__text" aria-live="polite">
          <p className="welcome-modal__sr">
            Step {step + 1} of {count}
          </p>
          <h2 id="welcome-modal-title" className="welcome-modal__title">
            {slide.title}
          </h2>
          <p id="welcome-modal-body" className="welcome-modal__p">
            {slide.body}
          </p>
          {note && <p className="welcome-modal__note">{note}</p>}
        </div>

        <div className="welcome-modal__footer">
          <button type="button" className="welcome-modal__skip" onClick={onDismiss}>
            Skip
          </button>
          <div className="welcome-modal__footer-actions">
            {!isFirst && (
              <button
                type="button"
                className="welcome-modal__back"
                onClick={() => setStep((s) => Math.max(s - 1, 0))}
              >
                Back
              </button>
            )}
            {/* One element for Next and Get started, so it keeps focus. */}
            <button
              ref={primaryRef}
              type="button"
              className="welcome-modal__primary"
              onClick={() => (isLast ? onDismiss() : setStep((s) => s + 1))}
            >
              {isLast ? "Get started" : "Next"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
