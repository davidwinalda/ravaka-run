export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="rounded-card border border-dashed border-rule-strong bg-panel px-5 py-6 text-center">
      <div className="text-[13.5px] text-subtle">{title}</div>
      {hint && <div className="mt-1 text-[12px] text-faint">{hint}</div>}
    </div>
  );
}
