import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { renderDocPage } from "@/components/DocRenderer";
import { getAllDocs, getDocBySlug } from "@/lib/docs";
import { resolveDocsHref } from "@/lib/host-routing";

export function generateStaticParams() {
  return getAllDocs().map((d) => ({ slug: d.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const doc = getDocBySlug(slug);
  if (!doc) return { title: "Not Found | d5markets Docs" };
  const headerStore = await headers();
  const host = headerStore.get("x-forwarded-host") ?? headerStore.get("host");
  return {
    title: `${doc.meta.title} | d5markets Docs`,
    description: doc.meta.description,
    alternates: {
      canonical: resolveDocsHref(slug, host),
    },
  };
}

export default async function DocSlugPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const view = await renderDocPage(slug);
  if (!view) notFound();
  return view;
}
