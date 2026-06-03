import {
  Users,
  UsersRound,
  KeyRound,
  Lock,
  Cpu,
  CreditCard,
  ScrollText,
  Archive,
  ShieldCheck,
  ChevronRight,
  type LucideIcon,
} from "lucide-react";
import { GithubIcon } from "@/components/github-icon";
import { AppShell, PageBody } from "@/components/app-shell";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const ORG = {
  name: "Automation Workz",
  plan: "demo",
  region: "default",
};

type SectionRow = {
  label: string;
  href: string;
  icon: LucideIcon | typeof GithubIcon;
};

const SECTIONS: SectionRow[] = [
  { label: "Members", href: "#", icon: Users },
  { label: "Teams", href: "#", icon: UsersRound },
  { label: "GitHub Installations", href: "/onboarding/github", icon: GithubIcon },
  { label: "API Keys", href: "/settings/api-keys", icon: KeyRound },
  { label: "Secrets", href: "/settings/secrets", icon: Lock },
  { label: "Models", href: "/settings/models", icon: Cpu },
  { label: "Usage & Billing", href: "/settings/usage", icon: CreditCard },
  { label: "Audit Logs", href: "/audit", icon: ScrollText },
  { label: "Retention Policy", href: "#", icon: Archive },
  { label: "Security", href: "#", icon: ShieldCheck },
];

export default function OrgPage() {
  return (
    <AppShell active="org" title="Organization Settings">
      <PageBody className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>{ORG.name}</CardTitle>
            <CardDescription>Organization summary</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <dt className="text-xs text-muted-foreground">Organization</dt>
                <dd className="font-medium">{ORG.name}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Plan</dt>
                <dd className="font-medium">{ORG.plan}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Region</dt>
                <dd className="font-medium">{ORG.region}</dd>
              </div>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Sections</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {SECTIONS.map((section) => {
              const Icon = section.icon;
              return (
                <a
                  key={section.label}
                  href={section.href}
                  className="-mx-2 flex items-center gap-3 rounded-md px-2 py-3 transition-colors first:pt-0 last:pb-0 hover:bg-accent hover:text-accent-foreground"
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="flex-1 text-sm font-medium">{section.label}</span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </a>
              );
            })}
          </CardContent>
        </Card>
      </PageBody>
    </AppShell>
  );
}
