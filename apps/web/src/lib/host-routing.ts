export const ROOT_DOMAIN = "d5markets.xyz";
export const MARKETING_ORIGIN = "https://d5markets.xyz";
export const APP_ORIGIN = "https://app.d5markets.xyz";
export const DOCS_ORIGIN = "https://docs.d5markets.xyz";
export const DEFAULT_SITE_URL = MARKETING_ORIGIN;

export type HostKind = "marketing" | "www" | "app" | "docs" | "local";

export type HostRouteResult =
  | { action: "next" }
  | { action: "redirect"; location: string; status: 308 }
  | { action: "rewrite"; pathname: string };

const APP_PATH_PREFIXES = [
  "/trade",
  "/app",
  "/explore",
  "/feed",
  "/leaderboard",
  "/portfolio",
  "/login",
  "/wallet",
] as const;

export function normalizeHost(hostHeader: string | null | undefined): string {
  return (hostHeader ?? "").trim().toLowerCase().replace(/:\d+$/, "");
}

export function classifyHost(hostHeader: string | null | undefined): HostKind {
  const host = normalizeHost(hostHeader);
  if (host === ROOT_DOMAIN) return "marketing";
  if (host === `www.${ROOT_DOMAIN}`) return "www";
  if (host === `app.${ROOT_DOMAIN}`) return "app";
  if (host === `docs.${ROOT_DOMAIN}`) return "docs";
  return "local";
}

export function isProductionCustomHost(hostHeader: string | null | undefined): boolean {
  return classifyHost(hostHeader) !== "local";
}

function splitHref(href: string): { path: string; search: string; hash: string } {
  const hashIndex = href.indexOf("#");
  const hash = hashIndex >= 0 ? href.slice(hashIndex) : "";
  const withoutHash = hashIndex >= 0 ? href.slice(0, hashIndex) : href;
  const queryIndex = withoutHash.indexOf("?");
  const search = queryIndex >= 0 ? withoutHash.slice(queryIndex) : "";
  const path = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
  return { path: path || "/", search, hash };
}

function withSearch(pathname: string, search: string): string {
  return `${pathname}${search}`;
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isAppPath(pathname: string): boolean {
  return APP_PATH_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix));
}

export function isDocsPath(pathname: string): boolean {
  return pathname === "/docs" || pathname.startsWith("/docs/");
}

export function isPassthroughPath(pathname: string): boolean {
  if (pathname.startsWith("/_next") || pathname.startsWith("/api")) return true;
  if (pathname === "/robots.txt" || pathname === "/sitemap.xml") return true;
  const filename = pathname.split("/").pop() ?? "";
  if (/^(favicon|icon|manifest)\./i.test(filename)) return true;
  if (/\.[a-zA-Z0-9]+$/.test(pathname)) return true;
  return false;
}

function appDestinationPath(pathname: string): string {
  if (pathname === "/app") return "/trade";
  if (pathname.startsWith("/app/")) return `/trade${pathname.slice("/app".length)}`;
  return pathname;
}

function docsSubpath(pathname: string): string {
  if (pathname === "/docs") return "/";
  if (pathname.startsWith("/docs/")) return pathname.slice("/docs".length) || "/";
  return pathname;
}

function redirect(location: string): HostRouteResult {
  return { action: "redirect", location, status: 308 };
}

export function resolveHostRoute(input: {
  host: string;
  pathname: string;
  search?: string;
}): HostRouteResult {
  const kind = classifyHost(input.host);
  const pathname = input.pathname || "/";
  const search = input.search ?? "";

  if (kind === "local") return { action: "next" };

  if (kind === "www") {
    return redirect(`${MARKETING_ORIGIN}${withSearch(pathname, search)}`);
  }

  if (kind === "marketing") {
    if (isAppPath(pathname)) {
      return redirect(`${APP_ORIGIN}${withSearch(appDestinationPath(pathname), search)}`);
    }
    if (isDocsPath(pathname)) {
      return redirect(`${DOCS_ORIGIN}${withSearch(docsSubpath(pathname), search)}`);
    }
    return { action: "next" };
  }

  if (kind === "app") {
    if (pathname === "/") {
      return redirect(withSearch("/trade", search));
    }
    if (pathname === "/app" || pathname.startsWith("/app/")) {
      return redirect(withSearch(appDestinationPath(pathname), search));
    }
    if (isDocsPath(pathname)) {
      return redirect(`${DOCS_ORIGIN}${withSearch(docsSubpath(pathname), search)}`);
    }
    return { action: "next" };
  }

  if (isPassthroughPath(pathname)) return { action: "next" };

  if (pathname === "/trade" || pathname.startsWith("/trade/") || pathname === "/app" || pathname.startsWith("/app/")) {
    return redirect(`${APP_ORIGIN}${withSearch(appDestinationPath(pathname), search)}`);
  }
  if (isAppPath(pathname)) {
    return redirect(`${APP_ORIGIN}${withSearch(pathname, search)}`);
  }
  if (isDocsPath(pathname)) {
    return redirect(withSearch(docsSubpath(pathname), search));
  }
  if (pathname === "/") {
    return { action: "rewrite", pathname: "/docs" };
  }
  return { action: "rewrite", pathname: `/docs${pathname}` };
}

export function resolveSiteHref(href: string, hostHeader: string | null | undefined): string {
  if (!href.startsWith("/") || href.startsWith("//")) return href;

  const kind = classifyHost(hostHeader);
  const { path, search, hash } = splitHref(href);
  const suffix = `${search}${hash}`;

  if (kind === "local") return href;

  if (isDocsPath(path) || (kind === "docs" && path !== "/" && !isAppPath(path) && !isPassthroughPath(path))) {
    const subpath = isDocsPath(path) ? docsSubpath(path) : path;
    if (kind === "docs") return `${subpath}${suffix}`;
    return `${DOCS_ORIGIN}${subpath}${suffix}`;
  }

  if (path === "/") {
    if (kind === "marketing" || kind === "www") return `/${suffix}`.replace(/\/$/, "") || "/";
    return `${MARKETING_ORIGIN}/${suffix}`.replace(/\/$/, "") || MARKETING_ORIGIN;
  }

  if (isAppPath(path)) {
    const dest = appDestinationPath(path);
    if (kind === "app") return `${dest}${suffix}`;
    return `${APP_ORIGIN}${dest}${suffix}`;
  }

  return href;
}

export function resolveDocsHref(
  slug: string | null | undefined,
  hostHeader: string | null | undefined,
): string {
  const path = slug ? `/docs/${slug.replace(/^\/+/, "")}` : "/docs";
  return resolveSiteHref(path, hostHeader);
}

export function resolveSiteUrl(
  hostHeader?: string | null,
  override = process.env.NEXT_PUBLIC_SITE_URL,
): string {
  const configured = override?.trim();
  if (configured) return configured.replace(/\/$/, "");

  switch (classifyHost(hostHeader)) {
    case "app":
      return APP_ORIGIN;
    case "docs":
      return DOCS_ORIGIN;
    case "marketing":
    case "www":
      return MARKETING_ORIGIN;
    default:
      return DEFAULT_SITE_URL;
  }
}
