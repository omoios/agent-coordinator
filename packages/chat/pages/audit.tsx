import { useEffect, useMemo } from "react";
import { AppShell, PageBody } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { DEMO_AUDIT } from "@/lib/demo-data";
import { useAuditStore } from "@/store/audit-store";

const ACTORS = ["All actors", "Kevin", "CI Repair Bot key", "GitHub App"];
const RESOURCES = ["All resources", "runs", "secrets", "pull requests"];
const EVENTS = [
	"All events",
	"run.created",
	"secret.used",
	"approval.ok",
	"pr.opened",
];
const DATES = ["All time", "Today", "Last 7 days", "Last 30 days"];

function FilterSelect({
	placeholder,
	options,
}: {
	placeholder: string;
	options: string[];
}) {
	return (
		<Select>
			<SelectTrigger className="w-full sm:w-44">
				<SelectValue placeholder={placeholder} />
			</SelectTrigger>
			<SelectContent>
				{options.map((opt) => (
					<SelectItem key={opt} value={opt}>
						{opt}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

export default function AuditPage() {
  const { entries: storeEntries, fetchEntries } = useAuditStore();

  useEffect(() => {
    fetchEntries();
  }, [fetchEntries]);

  const displayEntries = useMemo(() => {
    const isReal = import.meta.env.VITE_CHAT_MODE === "real";
    if (!isReal) return DEMO_AUDIT;
    if (storeEntries.length === 0) return [];
    return storeEntries.map((e) => ({
      time: e.time,
      actor: e.actor,
      event: e.event,
      details: e.details,
    }));
  }, [storeEntries]);

	return (
		<AppShell active="audit" title="Audit Logs">
			<PageBody className="space-y-6">
				<div className="flex flex-wrap items-center gap-3">
					<FilterSelect placeholder="Actor" options={ACTORS} />
					<FilterSelect placeholder="Resource" options={RESOURCES} />
					<FilterSelect placeholder="Event" options={EVENTS} />
					<FilterSelect placeholder="Date" options={DATES} />
					<Input placeholder="Search…" className="w-full sm:w-56" />
				</div>

				<Card>
					<CardHeader>
						<CardTitle>Events</CardTitle>
					</CardHeader>
					<CardContent>
						<div className="overflow-x-auto">
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead className="w-28">Time</TableHead>
										<TableHead>Actor</TableHead>
										<TableHead>Event</TableHead>
										<TableHead>Details</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
                  {displayEntries.map((entry) => (
                    <TableRow key={`${entry.time}-${entry.actor}-${entry.event}-${entry.details}`}>
											<TableCell className="whitespace-nowrap text-muted-foreground">
												{entry.time}
											</TableCell>
											<TableCell className="whitespace-nowrap font-medium">
												{entry.actor}
											</TableCell>
											<TableCell>
												<Badge variant="outline" className="font-mono text-xs">
													{entry.event}
												</Badge>
											</TableCell>
											<TableCell className="text-muted-foreground">
												{entry.details}
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</div>
					</CardContent>
				</Card>
			</PageBody>
		</AppShell>
	);
}
