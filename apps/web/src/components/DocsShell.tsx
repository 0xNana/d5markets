"use client";

import { useState, type ReactNode } from "react";
import { SiteLink as Link } from "@/components/SiteLink";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Menu,
  Moon,
  Sun,
  X,
} from "lucide-react";
import type { DocHeading, DocMeta } from "@/lib/docs";
import { useD5Store } from "@/lib/store";

interface DocsShellProps {
  groupedDocs: Array<{ section: string; items: DocMeta[] }>;
  allDocs: DocMeta[];
  currentMeta: DocMeta;
  headings: DocHeading[];
  children: ReactNode;
}

export function DocsShell({
  groupedDocs,
  allDocs,
  currentMeta,
  headings,
  children,
}: DocsShellProps) {
  const theme = useD5Store((s) => s.theme);
  const setTheme = useD5Store((s) => s.setTheme);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const curIndex = allDocs.findIndex((d) => d.slug === currentMeta.slug);
  const prevDoc = curIndex > 0 ? allDocs[curIndex - 1] : null;
  const nextDoc = curIndex >= 0 && curIndex < allDocs.length - 1 ? allDocs[curIndex + 1] : null;

  const renderSidebarNav = (onPick?: () => void) => (
    <nav className="space-y-6 text-xs">
      {groupedDocs.map((group) => (
        <div key={group.section} className="space-y-1.5">
          <div className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-[var(--ph-dim)]">
            {group.section}
          </div>
          <div className="space-y-0.5">
            {group.items.map((item) => {
              const active = item.slug === currentMeta.slug;
              return (
                <Link
                  key={item.slug}
                  href={`/docs/${item.slug}`}
                  onClick={onPick}
                  className={`block px-2.5 py-1.5 rounded-lg font-medium transition ${
                    active
                      ? "bg-[var(--ph-active)] text-[var(--ph-text)] font-semibold"
                      : "text-[var(--ph-muted)] hover:bg-[var(--ph-hover)] hover:text-[var(--ph-text)]"
                  }`}
                >
                  {item.title}
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen flex flex-col bg-[var(--ph-bg)] text-[var(--ph-text)] transition-colors duration-200">
      {/* Top Docs Bar */}
      <header className="sticky top-0 z-40 h-16 border-b border-[var(--ph-border)] bg-[var(--ph-bg)]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-full flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 rounded-lg bg-[var(--ph-surface)] border border-[var(--ph-border)] text-[var(--ph-muted)]"
              aria-label="Open docs navigation"
            >
              <Menu className="h-4 w-4" />
            </button>

            <Link href="/" className="flex items-center gap-2 font-bold text-base tracking-tight">
              <span className="h-7 w-7 rounded-lg bg-[var(--ph-primary)] text-[var(--ph-on-primary)] flex items-center justify-center text-xs font-black">
                d5
              </span>
              <span>d5markets</span>
            </Link>

            <Link
              href="/docs"
              className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] text-[var(--ph-accent)]"
            >
              <BookOpen className="h-3 w-3" /> Docs
            </Link>
          </div>

          <nav className="hidden md:flex items-center gap-5 text-xs font-medium text-[var(--ph-muted)]">
            <Link href="/docs/quickstart" className="hover:text-[var(--ph-text)] transition">
              Quickstart
            </Link>
            <Link href="/docs/smart-contracts" className="hover:text-[var(--ph-text)] transition">
              Contracts
            </Link>
            <Link href="/docs/x402-ai-agents" className="hover:text-[var(--ph-text)] transition">
              x402 Agents
            </Link>
            <Link href="/docs/api-and-websocket" className="hover:text-[var(--ph-text)] transition">
              API &amp; WS
            </Link>
          </nav>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="p-2 rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] hover:border-[var(--ph-border-button)] text-[var(--ph-muted)] hover:text-[var(--ph-text)] transition"
              title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              aria-label="Toggle theme"
            >
              {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
            <Link
              href="/trade"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--ph-primary)] text-[var(--ph-on-primary)] text-xs font-bold hover:opacity-90 transition"
            >
              Launch Terminal <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* Mobile Nav Drawer */}
      {mobileNavOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex bg-black/60 backdrop-blur-xs"
          onClick={() => setMobileNavOpen(false)}
        >
          <aside
            className="w-72 max-w-[85vw] h-full bg-[var(--ph-surface)] border-r border-[var(--ph-border-panel)] p-4 overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-[var(--ph-border)]">
              <span className="text-xs font-bold">d5markets Documentation</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1 rounded-lg hover:bg-[var(--ph-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {renderSidebarNav(() => setMobileNavOpen(false))}
          </aside>
        </div>
      )}

      {/* 3-Column Documentation Layout */}
      <div className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 lg:py-10 flex gap-8">
        {/* Left Navigation Sidebar */}
        <aside className="hidden lg:block w-60 shrink-0">
          <div className="sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto pr-2">
            {renderSidebarNav()}
          </div>
        </aside>

        {/* Center MDX Article */}
        <article className="flex-1 min-w-0 max-w-3xl">
          <div className="mb-6 pb-5 border-b border-[var(--ph-border)]">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--ph-accent)] mb-2">
              {currentMeta.section}
            </div>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
              {currentMeta.title}
            </h1>
            {currentMeta.description && (
              <p className="text-sm sm:text-base text-[var(--ph-muted)] mt-2 leading-relaxed">
                {currentMeta.description}
              </p>
            )}
          </div>

          <div className="mdx-article">{children}</div>

          {/* Previous / Next Navigation Cards */}
          <div className="mt-12 pt-6 border-t border-[var(--ph-border)] grid grid-cols-1 sm:grid-cols-2 gap-3">
            {prevDoc ? (
              <Link
                href={`/docs/${prevDoc.slug}`}
                className="rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] hover:border-[var(--ph-border-button)] p-4 transition"
              >
                <div className="text-[11px] text-[var(--ph-dim)] flex items-center gap-1">
                  <ArrowLeft className="h-3 w-3" /> Previous
                </div>
                <div className="text-sm font-bold mt-1">{prevDoc.title}</div>
              </Link>
            ) : (
              <div />
            )}

            {nextDoc && (
              <Link
                href={`/docs/${nextDoc.slug}`}
                className="rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] hover:border-[var(--ph-border-button)] p-4 text-right transition"
              >
                <div className="text-[11px] text-[var(--ph-dim)] inline-flex items-center gap-1 justify-end w-full">
                  Next <ArrowRight className="h-3 w-3" />
                </div>
                <div className="text-sm font-bold mt-1">{nextDoc.title}</div>
              </Link>
            )}
          </div>
        </article>

        {/* Right Table of Contents */}
        <aside className="hidden xl:block w-56 shrink-0">
          <div className="sticky top-24 space-y-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ph-dim)]">
              On this page
            </div>
            {headings.length === 0 ? (
              <div className="text-xs text-[var(--ph-faint)]">Overview</div>
            ) : (
              <ul className="space-y-1.5 text-xs border-l border-[var(--ph-border)] pl-3">
                {headings.map((h) => (
                  <li key={h.id} className={h.level === 3 ? "pl-3" : ""}>
                    <a
                      href={`#${h.id}`}
                      className="text-[var(--ph-muted)] hover:text-[var(--ph-text)] transition block py-0.5 leading-snug"
                    >
                      {h.text}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
