import type { ReactElement } from "react";

const mockGetDocTree = jest.fn();
const mockGetDocContent = jest.fn();

// Relative paths: next/jest rewrites "@/" in imports but not in jest.mock().
jest.mock("../../src/lib/docs", () => ({
  getDocTree: () => mockGetDocTree(),
  getDocContent: (path: string) => mockGetDocContent(path),
}));

jest.mock("../../src/components/docs/DocsClient", () => ({
  __esModule: true,
  default: () => null,
}));

import DocsPage, { generateMetadata } from "@/app/docs/page";

const TREE = [{ name: "README.md", path: "README.md", type: "file" }];
const CONTENT: Record<string, string> = {
  "README.md": "# Readme",
  "docs/api/README.md": "# API",
};

type DocsClientProps = {
  files: unknown;
  initialPath: string;
  initialContent: string;
};

async function renderPage(file?: string) {
  const element = (await DocsPage({
    searchParams: Promise.resolve(file ? { file } : {}),
  })) as ReactElement<DocsClientProps>;
  return element.props;
}

const mockFetch = jest.fn();

beforeEach(() => {
  mockGetDocTree.mockReset().mockReturnValue(TREE);
  mockGetDocContent
    .mockReset()
    .mockImplementation((path: string) => CONTENT[path] ?? null);
  mockFetch.mockReset();
  global.fetch = mockFetch;
});

describe("DocsPage (server)", () => {
  it("renders README.md by default", async () => {
    const props = await renderPage();

    expect(props.files).toBe(TREE);
    expect(props.initialPath).toBe("README.md");
    expect(props.initialContent).toBe("# Readme");
  });

  it("renders the requested file", async () => {
    const props = await renderPage("docs/api/README.md");

    expect(props.initialPath).toBe("docs/api/README.md");
    expect(props.initialContent).toBe("# API");
  });

  it("falls back to README content when the requested file is missing", async () => {
    const props = await renderPage("docs/nope.md");

    expect(props.initialPath).toBe("docs/nope.md");
    expect(props.initialContent).toBe("# Readme");
  });

  it("renders empty content when even README is missing", async () => {
    mockGetDocContent.mockReturnValue(null);

    const props = await renderPage();

    expect(props.initialContent).toBe("");
  });

  it("reads docs directly and never makes an HTTP request", async () => {
    await renderPage("docs/api/README.md");

    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockGetDocTree).toHaveBeenCalled();
  });
});

describe("generateMetadata", () => {
  it("titles the page from the file name", async () => {
    const metadata = await generateMetadata({
      searchParams: Promise.resolve({ file: "docs/guides/getting-started.md" }),
    });

    expect(metadata.title).toBe("Getting Started - sunny-stack.com Docs");
  });
});
