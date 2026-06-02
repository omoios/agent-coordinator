import { useCallback, useState } from "react";

export interface MockAttachment {
  id: string;
  name: string;
  sizeBytes: number;
  mimeType: string;
}

interface FileAttachmentStripProps {
  initialAttachments?: MockAttachment[];
  onAdd?: (file: MockAttachment) => void;
  onRemove?: (id: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileIcon(mimeType: string): string {
  if (mimeType.startsWith("image/")) return "🖼️";
  if (mimeType.startsWith("text/")) return "📄";
  if (mimeType.includes("pdf")) return "📕";
  if (mimeType.includes("json")) return "{}";
  return "📎";
}

export function FileAttachmentStrip({
  initialAttachments,
  onAdd,
  onRemove,
}: FileAttachmentStripProps) {
  const [attachments, setAttachments] = useState<MockAttachment[]>(
    initialAttachments ?? [],
  );
  const [dragOver, setDragOver] = useState(false);

  const addFile = useCallback(
    (file: MockAttachment) => {
      setAttachments((prev) => [...prev, file]);
      onAdd?.(file);
    },
    [onAdd],
  );

  const removeFile = useCallback(
    (id: string) => {
      setAttachments((prev) => prev.filter((a) => a.id !== id));
      onRemove?.(id);
    },
    [onRemove],
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    if (e.currentTarget === e.target) setDragOver(false);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const files = Array.from(e.dataTransfer.files);
      for (const file of files) {
        addFile({
          id: `mock-${file.name}-${Date.now()}`,
          name: file.name,
          sizeBytes: file.size,
          mimeType: file.type || "application/octet-stream",
        });
      }
    },
    [addFile],
  );

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative"
    >
      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-3 py-2">
          {attachments.map((a) => (
            <span
              key={a.id}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900/60 px-2 py-1 text-xs text-zinc-300"
            >
              <span className="text-[10px]">{fileIcon(a.mimeType)}</span>
              <span className="max-w-[120px] truncate font-mono">{a.name}</span>
              <span className="text-zinc-500">{formatBytes(a.sizeBytes)}</span>
              <button
                type="button"
                onClick={() => removeFile(a.id)}
                className="ml-0.5 text-zinc-600 hover:text-zinc-300"
                aria-label={`Remove ${a.name}`}
              >
                ✕
              </button>
            </span>
          ))}
        </div>
      )}
      {dragOver && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center rounded-lg border-2 border-dashed border-cyan-500/50 bg-zinc-950/80">
          <p className="text-xs text-cyan-300">Drop files here</p>
        </div>
      )}
    </div>
  );
}
