import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { renderDocPage } from "@/components/DocRenderer";
import { getDocBySlug } from "@/lib/docs";

export async function generateMetadata(): Promise<Metadata> {
  const doc = getDocBySlug("introduction");
  return {
    title: doc ? `${doc.meta.title} | d5markets Docs` : "d5markets Docs",
    description: doc?.meta.description,
  };
}

export default async function DocsIndexPage() {
  const view = await renderDocPage("introduction");
  if (!view) notFound();
  return view;
}
