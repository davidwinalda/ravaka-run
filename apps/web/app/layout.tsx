import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { Logo } from "@/components/Logo";
import { NavMenu } from "@/components/NavMenu";
import { NavSearch } from "@/components/NavSearch";
import { ThemeToggle } from "@/components/ThemeToggle";

// Apply the saved theme before first paint (no flash).
const THEME_SCRIPT = `try{var t=localStorage.getItem("ravaka.theme");if(t==="dark"||(!t&&window.matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark")}catch(e){}`;

export const metadata: Metadata = {
  title: "Ravaka Run — run intelligence. Verify outcomes.",
  description:
    "The reliability layer for AI-native software. Define what success means. Execute with any model. Verify every result. Recover when allowed, block when it is a permission or budget problem.",
};

const NAV = [
  { href: "/docs", label: "Docs" },
  { href: "/docs/primitives", label: "Primitives" },
  { href: "/docs/frameworks", label: "Frameworks" },
  { href: "/docs/agents", label: "Agents" },
  { href: "/docs/guides", label: "Guides" },
];

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="font-sans antialiased">
        <header className="border-b border-border bg-panel">
          <div className="mx-auto flex max-w-6xl items-center gap-6 px-6 py-3">
            <Link href="/" aria-label="Ravaka Run home" className="flex items-center">
              <Logo className="h-8 w-auto" />
            </Link>
            <nav className="hidden items-center gap-5 text-[13.5px] text-subtle md:flex">
              {NAV.map((n) => (
                <Link key={n.href} href={n.href} className="hover:text-ink">
                  {n.label}
                </Link>
              ))}
            </nav>
            <div className="ml-auto flex items-center gap-5">
              <div className="hidden md:block">
                <NavMenu />
              </div>
              <Link
                href="/docs#quick-start"
                className="rounded-lg border border-brand bg-brand px-3 py-1.5 text-[12.5px] font-medium text-ink hover:border-brand-strong hover:bg-brand-strong"
              >
                Quickstart
              </Link>
              <ThemeToggle />
              <NavSearch />
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-6 py-10">{children}</main>
        <footer className="mx-auto flex max-w-6xl flex-wrap gap-x-6 gap-y-1 px-6 pb-10 pt-6 font-mono text-[12px] text-faint">
          <span>ravaka run · the reliability layer for AI-native software</span>
          <span>every number on this site comes from a real run</span>
        </footer>
      </body>
    </html>
  );
}
