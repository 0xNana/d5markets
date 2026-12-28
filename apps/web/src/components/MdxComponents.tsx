import type { ReactNode } from "react";
import { SiteLink as Link } from "@/components/SiteLink";
import { AlertTriangle, ArrowRight, ExternalLink, Info, Sparkles } from "lucide-react";
import { slugifyHeading } from "@/lib/docs";

function extractText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (node && typeof node === "object" && "props" in node) {
    return extractText((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return "";
}

export function Callout({
  type = "info",
  title,
  children,
}: {
  type?: "info" | "tip" | "warn";
  title?: string;
  children: ReactNode;
}) {
  const styles =
    type === "warn"
      ? "border-[var(--ph-warn)]/40 bg-[var(--ph-warn)]/10 text-[var(--ph-text)]"
      : type === "tip"
        ? "border-[var(--ph-up)]/40 bg-[var(--ph-up)]/10 text-[var(--ph-text)]"
        : "border-[var(--ph-accent)]/40 bg-[var(--ph-accent)]/10 text-[var(--ph-text)]";

  const Icon = type === "warn" ? AlertTriangle : type === "tip" ? Sparkles : Info;
  const iconColor =
    type === "warn"
      ? "text-[var(--ph-warn)]"
      : type === "tip"
        ? "text-[var(--ph-profit)]"
        : "text-[var(--ph-accent)]";

  return (
    <div className={`my-5 rounded-xl border p-4 text-xs sm:text-sm leading-relaxed ${styles}`}>
      <div className="flex items-start gap-2.5">
        <Icon className={`h-4 w-4 mt-0.5 shrink-0 ${iconColor}`} />
        <div className="min-w-0 space-y-1">
          {title && <div className="font-bold text-[var(--ph-text)]">{title}</div>}
          <div className="text-[var(--ph-secondary)] [&>p]:my-0">{children}</div>
        </div>
      </div>
    </div>
  );
}

export function CardGrid({ children }: { children: ReactNode }) {
  return <div className="my-5 grid grid-cols-1 sm:grid-cols-2 gap-3.5">{children}</div>;
}

export function DocCard({
  title,
  href,
  description,
}: {
  title: string;
  href: string;
  description: string;
}) {
  return (
    <Link
      href={href}
      className="group rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] hover:border-[var(--ph-border-button)] p-4 transition block"
    >
      <div className="flex items-center justify-between gap-2 font-bold text-sm group-hover:text-[var(--ph-accent)] transition">
        <span>{title}</span>
        <ArrowRight className="h-3.5 w-3.5 text-[var(--ph-dim)] group-hover:text-[var(--ph-accent)] transition" />
      </div>
      <p className="text-xs text-[var(--ph-muted)] mt-1.5 leading-relaxed">{description}</p>
    </Link>
  );
}

export function ContractCard({
  name,
  address,
  role,
}: {
  name: string;
  address: string;
  role: string;
}) {
  return (
    <div className="my-3 rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[var(--ph-up)]" />
          <span className="font-bold text-sm">{name}</span>
          <span className="text-xs text-[var(--ph-dim)]">· {role}</span>
        </div>
        <code className="text-xs font-mono text-[var(--ph-accent)] break-all mt-1 block">
          {address}
        </code>
      </div>
      <a
        href={`https://stellar.expert/explorer/testnet/contract/${address}`}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border)] hover:border-[var(--ph-border-button)] text-xs font-semibold transition shrink-0"
      >
        Stellar Expert <ExternalLink className="h-3 w-3" />
      </a>
    </div>
  );
}

export function EndpointBadge({
  method,
  path,
  price,
}: {
  method: "GET" | "POST" | "DELETE" | "WS";
  path: string;
  price?: string;
}) {
  const methodCls =
    method === "GET"
      ? "bg-[var(--ph-accent)]/15 text-[var(--ph-accent)] border-[var(--ph-accent)]/30"
      : method === "POST"
        ? "bg-[var(--ph-up)]/15 text-[var(--ph-profit)] border-[var(--ph-up)]/30"
        : method === "DELETE"
          ? "bg-[var(--ph-down)]/15 text-[var(--ph-loss)] border-[var(--ph-down)]/30"
          : "bg-[var(--ph-boost)]/15 text-[var(--ph-boost-gold)] border-[var(--ph-boost)]/30";

  return (
    <div className="my-3 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
      <div className="flex items-center gap-2.5 min-w-0">
        <span className={`px-2 py-0.5 rounded-md border font-bold text-[10px] ${methodCls}`}>
          {method}
        </span>
        <span className="text-[var(--ph-text)] break-all">{path}</span>
      </div>
      {price && (
        <span className="px-2 py-0.5 rounded-md bg-[var(--ph-boost)]/15 text-[var(--ph-boost-gold)] border border-[var(--ph-boost)]/30 font-semibold text-[10px]">
          x402 · {price}
        </span>
      )}
    </div>
  );
}

export const mdxComponents = {
  Callout,
  CardGrid,
  DocCard,
  ContractCard,
  EndpointBadge,
  h1: ({ children }: { children?: ReactNode }) => (
    <h1 className="text-3xl font-bold tracking-tight text-[var(--ph-text)] mt-2 mb-4">
      {children}
    </h1>
  ),
  h2: ({ children }: { children?: ReactNode }) => {
    const id = slugifyHeading(extractText(children));
    return (
      <h2
        id={id}
        className="scroll-mt-24 text-xl font-bold tracking-tight text-[var(--ph-text)] mt-10 mb-3 pb-2 border-b border-[var(--ph-border)] group"
      >
        <a href={`#${id}`} className="hover:text-[var(--ph-accent)] transition">
          {children}
        </a>
      </h2>
    );
  },
  h3: ({ children }: { children?: ReactNode }) => {
    const id = slugifyHeading(extractText(children));
    return (
      <h3
        id={id}
        className="scroll-mt-24 text-base font-bold text-[var(--ph-text)] mt-6 mb-2"
      >
        {children}
      </h3>
    );
  },
  p: ({ children }: { children?: ReactNode }) => (
    <p className="text-sm text-[var(--ph-secondary)] leading-7 my-3.5">{children}</p>
  ),
  ul: ({ children }: { children?: ReactNode }) => (
    <ul className="list-disc pl-5 space-y-1.5 text-sm text-[var(--ph-secondary)] my-3.5">
      {children}
    </ul>
  ),
  ol: ({ children }: { children?: ReactNode }) => (
    <ol className="list-decimal pl-5 space-y-1.5 text-sm text-[var(--ph-secondary)] my-3.5">
      {children}
    </ol>
  ),
  li: ({ children }: { children?: ReactNode }) => <li className="leading-6">{children}</li>,
  strong: ({ children }: { children?: ReactNode }) => (
    <strong className="font-semibold text-[var(--ph-text)]">{children}</strong>
  ),
  a: ({ href, children }: { href?: string; children?: ReactNode }) => {
    const url = href ?? "#";
    if (url.startsWith("/")) {
      return (
        <Link href={url} className="text-[var(--ph-accent)] font-medium hover:underline">
          {children}
        </Link>
      );
    }
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="text-[var(--ph-accent)] font-medium hover:underline"
      >
        {children}
      </a>
    );
  },
  code: ({ className, children }: { className?: string; children?: ReactNode }) => {
    const isBlock = Boolean(className?.includes("language-"));
    if (isBlock) {
      return <code className="font-mono text-xs leading-6">{children}</code>;
    }
    const longToken = extractText(children).length >= 40;
    return (
      <code
        className={`px-1.5 py-0.5 rounded-md bg-[var(--ph-raised)] border border-[var(--ph-border)] font-mono text-[12px] text-[var(--ph-text)] ${
          longToken ? "break-all" : ""
        }`}
      >
        {children}
      </code>
    );
  },
  pre: ({ children }: { children?: ReactNode }) => (
    <pre className="my-4 rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 overflow-x-auto text-xs font-mono text-[var(--ph-secondary)]">
      {children}
    </pre>
  ),
  blockquote: ({ children }: { children?: ReactNode }) => (
    <blockquote className="my-4 border-l-2 border-[var(--ph-accent)] pl-4 italic text-sm text-[var(--ph-muted)]">
      {children}
    </blockquote>
  ),
  table: ({ children }: { children?: ReactNode }) => (
    <div className="my-5 rounded-xl border border-[var(--ph-border-panel)] bg-[var(--ph-surface)] overflow-x-auto">
      <table className="w-full text-left border-collapse text-xs sm:text-sm">{children}</table>
    </div>
  ),
  thead: ({ children }: { children?: ReactNode }) => (
    <thead className="bg-[var(--ph-raised)] border-b border-[var(--ph-border)] text-[var(--ph-dim)] text-xs uppercase tracking-wider">
      {children}
    </thead>
  ),
  th: ({ children }: { children?: ReactNode }) => (
    <th className="px-4 py-2.5 font-semibold">{children}</th>
  ),
  td: ({ children }: { children?: ReactNode }) => (
    <td className="px-4 py-2.5 border-t border-[var(--ph-border)] text-[var(--ph-secondary)] tabular-nums">
      {children}
    </td>
  ),
  hr: () => <hr className="my-8 border-[var(--ph-border)]" />,
};
