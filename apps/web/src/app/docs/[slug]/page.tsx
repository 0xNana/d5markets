import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { renderDocPage } from "@/components/DocRenderer";
import { getAllDocs, getDocBySlug } from "@/lib/docs";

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
  return {
    title: `${doc.meta.title} | d5markets Docs`,
    description: doc.meta.description,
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
