import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import { CodeBlock, InlineCode } from "../code-block";
import { MarkdownRenderer, StreamingMarkdownRenderer } from "../markdown-renderer";

describe("InlineCode", () => {
  it("renders inline code without the copy button", () => {
    render(<InlineCode>const x = 1</InlineCode>);
    expect(screen.queryByRole("button", { name: /copy/i })).toBeNull();
    expect(screen.getByText("const x = 1")).toBeInTheDocument();
  });
});

describe("CodeBlock", () => {
  it("shows language badge and copy button for block code", () => {
    render(<CodeBlock className="language-typescript">const x = 1;</CodeBlock>);
    expect(screen.getByText("typescript")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /copy/i })).toBeInTheDocument();
  });

  it("copy button copies the exact code text via copyFn", async () => {
    const user = userEvent.setup();
    const copyFn = vi.fn().mockResolvedValue(undefined);
    render(
      <CodeBlock className="language-python" copyFn={copyFn}>
        print("hello")
      </CodeBlock>,
    );
    await user.click(screen.getByRole("button", { name: /copy/i }));
    expect(copyFn).toHaveBeenCalledWith('print("hello")');
  });

  it("shows Copied! feedback after successful copy", async () => {
    const user = userEvent.setup();
    const copyFn = vi.fn().mockResolvedValue(undefined);
    render(
      <CodeBlock className="language-js" copyFn={copyFn}>
        console.log()
      </CodeBlock>,
    );
    await user.click(screen.getByRole("button", { name: /copy/i }));
    expect(await screen.findByText("Copied!")).toBeInTheDocument();
  });

  it("uses 'text' as fallback when no language is provided", () => {
    render(<CodeBlock>some code</CodeBlock>);
    expect(screen.getByText("text")).toBeInTheDocument();
  });
});

describe("MarkdownRenderer", () => {
  it("renders a paragraph from markdown text", () => {
    render(<MarkdownRenderer content="Hello world" />);
    expect(screen.getByText("Hello world")).toBeInTheDocument();
  });

  it("renders bold inline formatting", () => {
    render(<MarkdownRenderer content="This is **bold** text" />);
    // streamdown renders emphasis as a styled span tagged with
    // data-streamdown="strong" rather than a semantic <strong> element.
    const bold = screen.getByText("bold");
    expect(bold.getAttribute("data-streamdown")).toBe("strong");
  });

  it("routes fenced code blocks through the Pierre-backed CodeBlock", () => {
    const md = "```ts\nconst x = 1;\n```";
    render(<MarkdownRenderer content={md} />);
    // The language badge proves our `components.code` override was invoked
    // (streamdown delegated the fence to CodeBlock rather than its own renderer).
    expect(screen.getByText("ts")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /copy/i }),
    ).toBeInTheDocument();
  });
});

describe("StreamingMarkdownRenderer", () => {
  it("renders partial markdown without throwing", () => {
    expect(() => {
      render(<StreamingMarkdownRenderer content="Hello **incomplete" />);
    }).not.toThrow();
  });

  it("renders partial fenced code without throwing", () => {
    expect(() => {
      render(<StreamingMarkdownRenderer content={"```ts\nconst x"} />);
    }).not.toThrow();
  });

  it("renders progressive content updates without throwing", () => {
    const { rerender } = render(<StreamingMarkdownRenderer content="Hello" />);
    expect(() =>
      rerender(<StreamingMarkdownRenderer content="Hello **world**" />),
    ).not.toThrow();
    expect(() =>
      rerender(
        <StreamingMarkdownRenderer content={"Hello **world**\n\nNew paragraph"} />,
      ),
    ).not.toThrow();
  });
});
