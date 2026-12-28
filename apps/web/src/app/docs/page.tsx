import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { renderDocPage } from "@/components/DocRenderer";
import { getDocBySlug } from "@/lib/docs";
import { resolveDocsHref } from "@/lib/host-routing";

export async function generateMetadata(): Promise<Metadata> {
  const doc = getDocBySlug("introduction");
  const headerStore = await headers();
  const host = headerStore.get("x-forwarded-host") ?? headerStore.get("host");
  return {
    title: doc ? `${doc.meta.title} | d5markets Docs` : "d5markets Docs",
    description: doc?.meta.description,
    alternates: {
      canonical: resolveDocsHref(null, host),
    },
  };
}

export default async function DocsIndexPage() {
  const view = await renderDocPage("introduction");
  if (!view) notFound();
  return view;
}
