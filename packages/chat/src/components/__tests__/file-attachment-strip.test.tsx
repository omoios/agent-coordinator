import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import {
  FileAttachmentStrip,
  type MockAttachment,
} from "../file-attachment-strip";

const FIXTURE_A: MockAttachment = {
  id: "a",
  name: "config.json",
  sizeBytes: 1024,
  mimeType: "application/json",
};

const FIXTURE_B: MockAttachment = {
  id: "b",
  name: "photo.png",
  sizeBytes: 2_048_000,
  mimeType: "image/png",
};

describe("FileAttachmentStrip", () => {
  it("renders nothing when empty and no drag", () => {
    const { container } = render(<FileAttachmentStrip />);
    expect(container.querySelector("span")).toBeNull();
  });

  it("renders initial attachments", () => {
    render(<FileAttachmentStrip initialAttachments={[FIXTURE_A]} />);
    expect(screen.getByText("config.json")).toBeInTheDocument();
    expect(screen.getByText("1.0 KB")).toBeInTheDocument();
  });

  it("removes an attachment via the ✕ button", () => {
    const onRemove = vi.fn();
    render(
      <FileAttachmentStrip
        initialAttachments={[FIXTURE_A, FIXTURE_B]}
        onRemove={onRemove}
      />,
    );
    expect(screen.getByText("config.json")).toBeInTheDocument();
    expect(screen.getByText("photo.png")).toBeInTheDocument();

    const buttons = screen.getAllByRole("button", { name: /Remove/ });
    fireEvent.click(buttons[0]);
    expect(onRemove).toHaveBeenCalledWith("a");
    expect(screen.queryByText("config.json")).not.toBeInTheDocument();
    expect(screen.getByText("photo.png")).toBeInTheDocument();
  });

  it("formats file sizes correctly", () => {
    render(
      <FileAttachmentStrip
        initialAttachments={[
          { id: "1", name: "a.txt", sizeBytes: 500, mimeType: "text/plain" },
          {
            id: "2",
            name: "b.bin",
            sizeBytes: 3_145_728,
            mimeType: "application/octet-stream",
          },
        ]}
      />,
    );
    expect(screen.getByText("500 B")).toBeInTheDocument();
    expect(screen.getByText("3.0 MB")).toBeInTheDocument();
  });
});
