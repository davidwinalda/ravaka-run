import { DocsSidebar, DocsToc } from "@/components/docs/DocsNav";

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <div className="mt-8 grid gap-10 lg:grid-cols-[210px_minmax(0,1fr)_180px]">
        <aside className="lg:sticky lg:top-6 lg:self-start">
          <DocsSidebar />
        </aside>
        <article className="min-w-0">{children}</article>
        <aside className="hidden lg:sticky lg:top-6 lg:block lg:self-start">
          <DocsToc />
        </aside>
      </div>
    </div>
  );
}
