interface Props {
  filePath: string;
  language?: string;
}

export function FileCreateCard({ filePath, language }: Props) {
  return (
    <div className="surface my-1.5 overflow-hidden border-emerald-500/30">
      <div className="flex items-center gap-2 px-3 py-2">
        <span className="text-emerald-400 text-xs">✦</span>
        <span className="flex-1 min-w-0 font-mono text-xs text-foreground truncate" title={filePath}>
          {filePath}
        </span>
        {language && (
          <span className="shrink-0 rounded px-1.5 py-0.5 bg-muted font-mono text-xs text-muted-foreground">
            {language}
          </span>
        )}
        <span className="shrink-0 rounded px-1.5 py-0.5 bg-emerald-500/15 font-mono text-xs text-emerald-400">
          created
        </span>
      </div>
    </div>
  );
}
