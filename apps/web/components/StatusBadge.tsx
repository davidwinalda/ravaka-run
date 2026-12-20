// Semantic status: always an icon + a word, never colour alone (DESIGN_SYSTEM.md).
type Tone = "verified" | "blocked" | "warn" | "neutral";

const MAP: Record<string, { tone: Tone; icon: string; label?: string }> = {
  verified: { tone: "verified", icon: "✓" },
  blocked: { tone: "blocked", icon: "⛔" },
  failed: { tone: "blocked", icon: "✕" },
  cancelled: { tone: "neutral", icon: "–" },
  queued: { tone: "neutral", icon: "○", label: "queued" },
  running: { tone: "neutral", icon: "◌" },
  raw: { tone: "neutral", icon: "·" },
  fixture: { tone: "neutral", icon: "·" },
  estimated: { tone: "warn", icon: "~" },
};

const TONE: Record<Tone, string> = {
  verified: "border-verified/40 bg-verified/10 text-verified",
  blocked: "border-blocked/40 bg-blocked/10 text-blocked",
  warn: "border-warn/40 bg-warn/10 text-warn",
  neutral: "border-border bg-paper text-subtle",
};

export function StatusBadge({ status, label, className = "" }: { status: string; label?: string; className?: string }) {
  const m = MAP[status] ?? { tone: "neutral" as Tone, icon: "·" };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10.5px] leading-4 ${TONE[m.tone]} ${className}`}
    >
      <span aria-hidden="true">{m.icon}</span>
      {label ?? m.label ?? status}
    </span>
  );
}
