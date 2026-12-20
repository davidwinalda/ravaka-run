// One number with a label and an optional hint. Numbers use tabular mono.
export function Metric({
  label,
  value,
  hint,
  tone = "",
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: string;
}) {
  return (
    <div className="border-t border-border pt-3">
      <div className="text-[12px] text-faint">{label}</div>
      <div className={`tnum mt-1 font-mono text-[22px] leading-none ${tone}`}>{value}</div>
      {hint && <div className="mt-1.5 text-[12px] leading-4 text-subtle">{hint}</div>}
    </div>
  );
}
