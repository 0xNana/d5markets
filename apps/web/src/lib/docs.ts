import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";

export interface DocMeta {
  slug: string;
  title: string;
  description: string;
  section: string;
  order: number;
}

export interface DocHeading {
  id: string;
  text: string;
  level: 2 | 3;
}

export interface DocEntry {
  meta: DocMeta;
  content: string;
  headings: DocHeading[];
}

const SECTION_ORDER = [
  "Getting Started",
  "Trading Mechanics",
  "Stellar Protocol",
  "Developers & AI Agents",
] as const;

export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

const DOCS_DIR = path.join(process.cwd(), "src", "content", "docs");

function resolveDocsDir(): string {
  if (fs.existsSync(DOCS_DIR)) return DOCS_DIR;
  return path.join(process.cwd(), "apps", "web", "src", "content", "docs");
}

function extractHeadings(markdown: string): DocHeading[] {
  const headings: DocHeading[] = [];
  const lines = markdown.split("\n");
  let inCodeBlock = false;

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    const match = /^(##|###)\s+(.+)$/.exec(line.trim());
    if (!match) continue;
    const level = match[1] === "##" ? 2 : 3;
    const rawText = match[2]!.replace(/`([^`]+)`/g, "$1").trim();
    headings.push({
      id: slugifyHeading(rawText),
      text: rawText,
      level,
    });
  }
  return headings;
}

export function getAllDocs(): DocMeta[] {
  const dir = resolveDocsDir();
  if (!fs.existsSync(/*turbopackIgnore: true*/ dir)) return [];

  const files = fs.readdirSync(/*turbopackIgnore: true*/ dir).filter((f) => f.endsWith(".mdx"));
  const docs = files.map((file) => {
    const slug = file.replace(/\.mdx$/, "");
    const raw = fs.readFileSync(/*turbopackIgnore: true*/ path.join(dir, file), "utf8");
    const { data } = matter(raw);
    return {
      slug,
      title: String(data.title ?? slug),
      description: String(data.description ?? ""),
      section: String(data.section ?? "Getting Started"),
      order: Number(data.order ?? 99),
    };
  });

  return docs.sort((a, b) => {
    const secA = SECTION_ORDER.indexOf(a.section as (typeof SECTION_ORDER)[number]);
    const secB = SECTION_ORDER.indexOf(b.section as (typeof SECTION_ORDER)[number]);
    const normA = secA === -1 ? 99 : secA;
    const normB = secB === -1 ? 99 : secB;
    if (normA !== normB) return normA - normB;
    return a.order - b.order;
  });
}

export function getGroupedDocs(): Array<{ section: string; items: DocMeta[] }> {
  const all = getAllDocs();
  const map = new Map<string, DocMeta[]>();
  for (const s of SECTION_ORDER) map.set(s, []);
  for (const doc of all) {
    const list = map.get(doc.section) ?? [];
    list.push(doc);
    map.set(doc.section, list);
  }
  return Array.from(map.entries())
    .filter(([, items]) => items.length > 0)
    .map(([section, items]) => ({ section, items }));
}

export function getDocBySlug(slug: string): DocEntry | null {
  const dir = resolveDocsDir();
  const filePath = path.join(dir, `${slug}.mdx`);
  if (!fs.existsSync(/*turbopackIgnore: true*/ filePath)) return null;

  const raw = fs.readFileSync(/*turbopackIgnore: true*/ filePath, "utf8");
  const { data, content } = matter(raw);
  return {
    meta: {
      slug,
      title: String(data.title ?? slug),
      description: String(data.description ?? ""),
      section: String(data.section ?? "Getting Started"),
      order: Number(data.order ?? 99),
    },
    content,
    headings: extractHeadings(content),
  };
}
