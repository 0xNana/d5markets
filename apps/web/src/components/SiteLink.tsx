"use client";

import Link from "next/link";
import type { ComponentProps } from "react";
import { resolveSiteHref } from "@/lib/host-routing";
import { useSiteHost } from "@/components/HostProvider";

type SiteLinkProps = ComponentProps<typeof Link>;

export function SiteLink({ href, ...props }: SiteLinkProps) {
  const host = useSiteHost();
  const resolvedHref = typeof href === "string" ? resolveSiteHref(href, host) : href;
  return <Link href={resolvedHref} {...props} />;
}
