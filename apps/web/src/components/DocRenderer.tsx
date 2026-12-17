import * as jsxRuntime from "react/jsx-runtime";
import { evaluate } from "@mdx-js/mdx";
import remarkGfm from "remark-gfm";
import { DocsShell } from "@/components/DocsShell";
import { mdxComponents } from "@/components/MdxComponents";
import { getAllDocs, getDocBySlug, getGroupedDocs } from "@/lib/docs";

export async function renderDocPage(slug: string) {
  const doc = getDocBySlug(slug);
  if (!doc) return null;

  const { default: MdxContent } = await evaluate(doc.content, {
    ...jsxRuntime,
    remarkPlugins: [remarkGfm],
  });

  const groupedDocs = getGroupedDocs();
  const allDocs = getAllDocs();

  return (
    <DocsShell
      groupedDocs={groupedDocs}
      allDocs={allDocs}
      currentMeta={doc.meta}
      headings={doc.headings}
    >
      <MdxContent components={mdxComponents} />
    </DocsShell>
  );
}
