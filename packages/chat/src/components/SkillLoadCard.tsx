export interface SkillLoadCardProps {
  skillName: string;
  description?: string;
}

export function SkillLoadCard({ skillName, description }: SkillLoadCardProps) {
  return (
    <div className="surface my-1.5 flex items-center gap-2 px-3 py-2">
      <span>🧩</span>
      <div className="min-w-0 flex-1">
        <span className="text-xs font-medium text-foreground">{skillName}</span>
        {description && (
          <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-400 border border-emerald-500/30">
        Loaded
      </span>
    </div>
  );
}
