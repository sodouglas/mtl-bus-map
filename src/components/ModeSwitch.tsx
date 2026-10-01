export type PanelMode = "plan" | "browse";

interface Props {
  mode: PanelMode;
  onChange: (mode: PanelMode) => void;
}

const OPTIONS: { id: PanelMode; label: string }[] = [
  { id: "plan", label: "Plan a trip" },
  { id: "browse", label: "Browse routes" },
];

export function ModeSwitch({ mode, onChange }: Props) {
  return (
    <div className="mode-switch" role="tablist" aria-label="What do you want to do?">
      {OPTIONS.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={mode === o.id}
          className={`mode-switch-btn${mode === o.id ? " mode-switch-btn--on" : ""}`}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
