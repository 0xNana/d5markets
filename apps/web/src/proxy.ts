import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { resolveHostRoute } from "@/lib/host-routing";

function requestHost(request: NextRequest): string {
  return (
    request.headers.get("x-forwarded-host") ??
    request.headers.get("host") ??
    request.nextUrl.host
  );
}

export function proxy(request: NextRequest) {
  const result = resolveHostRoute({
    host: requestHost(request),
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
  });

  if (result.action === "redirect") {
    const location = result.location.startsWith("http")
      ? result.location
      : new URL(result.location, request.url).toString();
    return NextResponse.redirect(location, result.status);
  }

  if (result.action === "rewrite") {
    const url = request.nextUrl.clone();
    url.pathname = result.pathname;
    return NextResponse.rewrite(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
