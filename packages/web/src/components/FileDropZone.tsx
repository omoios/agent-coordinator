import { useState, useCallback } from "react";
import { useClient } from "../hooks/useClient.js";

export interface UploadedFile {
  path: string;
  bytes?: number;
  success: boolean;
  error?: string;
}

interface Props {
  sessionId: string;
  onUploaded: (file: UploadedFile) => void;
  children: React.ReactNode;
}

const TEXT_TYPE_RE = /^(text\/|application\/(json|xml|javascript|x-yaml|x-sh))/;

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("FileReader returned non-string result"));
        return;
      }
      const ix = result.indexOf(",");
      resolve(ix >= 0 ? result.slice(ix + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

/**
 * Drop-target wrapper around the chat surface. Files dropped anywhere
 * under it get sent through `session.files.put` and surface as
 * UploadedFile entries via `onUploaded` so the parent can render chips.
 * Drag-over fades the viewport so the user knows the drop will work.
 */
export function FileDropZone({ sessionId, onUploaded, children }: Props) {
  const client = useClient();
  const [hover, setHover] = useState(false);

  const onDragOver = useCallback((e: React.DragEvent) => {
    if (e.dataTransfer.types.includes("Files")) {
      e.preventDefault();
      setHover(true);
    }
  }, []);

  const onDragLeave = useCallback((e: React.DragEvent) => {
    // Only clear when leaving the wrapper, not its children.
    if (e.currentTarget === e.target) setHover(false);
  }, []);

  const onDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault();
      setHover(false);
      if (!client) return;
      const session = client.sessions.get(sessionId);
      const files = Array.from(e.dataTransfer.files);
      for (const file of files) {
        const target = `/workspace/${file.name}`;
        try {
          const isText = TEXT_TYPE_RE.test(file.type || "") || file.type === "";
          const content = isText ? await file.text() : await readAsBase64(file);
          const result = await session.files.put(target, content, {
            encoding: isText ? "utf-8" : "base64",
          });
          onUploaded({
            path: result.path ?? target,
            bytes: result.bytes ?? file.size,
            success: result.success !== false,
            error: result.error,
          });
        } catch (err) {
          onUploaded({
            path: target,
            success: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    },
    [client, sessionId, onUploaded],
  );

  return (
    <div
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className="relative flex h-full flex-col"
    >
      {children}
      {hover && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center border-2 border-dashed border-accent bg-zinc-950/80">
          <p className="rounded-lg bg-zinc-900 px-4 py-2 text-sm text-zinc-200">
            Drop to upload to <span className="font-mono">/workspace/</span>
          </p>
        </div>
      )}
    </div>
  );
}
