import type { Metadata } from "next";
import DocsClient from "@/components/docs/DocsClient";
import { getDocContent, getDocTree } from "@/lib/docs";

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ file?: string }>;
}): Promise<Metadata> {
  const { file } = await searchParams;
  const filePath = file ?? "README.md";
  const fileName =
    filePath.split("/").pop()?.replace(".md", "") ?? "Documentation";
  const title = fileName
    .replace(/-/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());

  return {
    title: `${title} - sunny-stack.com Docs`,
    description: `Technical documentation for sunny-stack.com: ${title}`,
  };
}

export default async function DocsPage({
  searchParams,
}: {
  searchParams: Promise<{ file?: string }>;
}) {
  const { file } = await searchParams;
  const requestedPath = file ?? "README.md";

  // Read straight from disk. The markdown files are bundled with this route
  // via outputFileTracingIncludes["/docs"] in next.config.ts.
  const tree = getDocTree();
  const content =
    getDocContent(requestedPath) ??
    // Unknown or invalid paths fall back to the README
    (requestedPath !== "README.md" ? getDocContent("README.md") : null) ??
    "";

  return (
    <DocsClient
      files={tree}
      initialPath={requestedPath}
      initialContent={content}
    />
  );
}
