import { useEffect, useMemo, useState } from "react";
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
import { type AuditFilters, useAuditStore } from "@/store/audit-store";

const IS_REAL = import.meta.env.VITE_CHAT_MODE === "real";

// Sentinel "all" labels. A select set to its sentinel means the filter is off.
const ALL_ACTORS = "All actors";
const ALL_RESOURCES = "All resources";
const ALL_EVENTS = "All events";
const ALL_TIME = "All time";

// Date presets shared by both modes. The label maps to a `dateFrom` cutoff.
const DATES = [ALL_TIME, "Today", "Last 7 days", "Last 30 days"];

// Demo-mode fallbacks. In real mode these are derived from loaded entries.
const DEMO_ACTORS = ["Kevin", "CI Repair Bot key", "GitHub App", "sandbox run_1024"];
const DEMO_RESOURCES = ["runs", "secrets", "pull requests"];
const DEMO_EVENTS = ["run.created", "secret.used", "command.run", "approval.ok", "pr.opened"];

// ISO cutoff for a date preset, or undefined for "All time" / unknown labels.
function dateCutoff(label: string): string | undefined {
	const now = Date.now();
	if (label === "Today") {
		const start = new Date();
		start.setHours(0, 0, 0, 0);
		return start.toISOString();
	}
	if (label === "Last 7 days") return new Date(now - 7 * 86_400_000).toISOString();
	if (label === "Last 30 days") return new Date(now - 30 * 86_400_000).toISOString();
	return undefined;
}

function FilterSelect({
	placeholder,
	options,
	value,
	onValueChange,
}: {
	placeholder: string;
	options: string[];
	value: string;
	onValueChange: (value: string) => void;
}) {
	return (
		<Select value={value} onValueChange={onValueChange}>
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

  // Actor is held as {label, value}: the label drives the controlled Select; the
  // value is the backend filter key (a user id in real mode, the name in demo).
  // Resolving the id at selection time keeps the `filters` memo independent of
  // `storeEntries`, which would otherwise loop (fetch -> entries -> filters -> fetch).
  const [actorFilter, setActorFilter] = useState(ALL_ACTORS);
  const [actorValue, setActorValue] = useState<string | null>(null);
  const [resourceFilter, setResourceFilter] = useState(ALL_RESOURCES);
  const [eventFilter, setEventFilter] = useState(ALL_EVENTS);
  const [dateFilter, setDateFilter] = useState(ALL_TIME);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  // Debounce the free-text search so each keystroke does not refetch.
  useEffect(() => {
    const handle = setTimeout(() => setDebouncedSearch(searchInput.trim()), 300);
    return () => clearTimeout(handle);
  }, [searchInput]);

  function selectActor(label: string) {
    setActorFilter(label);
    if (label === ALL_ACTORS) {
      setActorValue(null);
      return;
    }
    // In real mode the backend matches a user id; resolve the chosen name to its
    // id from the loaded entries (fallback to the label for demo mode).
    const match = storeEntries.find((e) => e.actor === label);
    setActorValue(match?.actorId ?? label);
  }

  const filters = useMemo<AuditFilters>(() => {
    const next: AuditFilters = {};
    if (actorFilter !== ALL_ACTORS && actorValue) next.actor = actorValue;
    if (resourceFilter !== ALL_RESOURCES) next.resource = resourceFilter;
    if (eventFilter !== ALL_EVENTS) next.event = eventFilter;
    const from = dateCutoff(dateFilter);
    if (from) next.dateFrom = from;
    if (debouncedSearch) next.search = debouncedSearch;
    return next;
  }, [actorFilter, actorValue, resourceFilter, eventFilter, dateFilter, debouncedSearch]);

  // Refetch (server-side in real mode, client-filtered in demo mode) whenever a
  // filter changes. fetchEntries is stable across renders (zustand selector).
  useEffect(() => {
    void fetchEntries(filters);
  }, [fetchEntries, filters]);

  // Filter dropdown options: derived from loaded entries in real mode, demo
  // constants otherwise. Keeps the dropdown values aligned with what the
  // backend can actually match (actor=userId, event=action, resource=targetType).
  const actorChoices = useMemo(() => {
    if (!IS_REAL) return [ALL_ACTORS, ...DEMO_ACTORS];
    const names = [...new Set(storeEntries.map((e) => e.actor))];
    return [ALL_ACTORS, ...names];
  }, [storeEntries]);

  const resourceChoices = useMemo(() => {
    if (!IS_REAL) return [ALL_RESOURCES, ...DEMO_RESOURCES];
    const resources = [
      ...new Set(storeEntries.map((e) => e.resource).filter((r): r is string => Boolean(r))),
    ];
    return [ALL_RESOURCES, ...resources];
  }, [storeEntries]);

  const eventChoices = useMemo(() => {
    if (!IS_REAL) return [ALL_EVENTS, ...DEMO_EVENTS];
    const events = [...new Set(storeEntries.map((e) => e.event))];
    return [ALL_EVENTS, ...events];
  }, [storeEntries]);

	return (
		<AppShell active="audit" title="Audit Logs">
			<PageBody className="space-y-6">
				<div className="flex flex-wrap items-center gap-3">
					<FilterSelect
						placeholder="Actor"
						options={actorChoices}
						value={actorFilter}
						onValueChange={selectActor}
					/>
					<FilterSelect
						placeholder="Resource"
						options={resourceChoices}
						value={resourceFilter}
						onValueChange={setResourceFilter}
					/>
					<FilterSelect
						placeholder="Event"
						options={eventChoices}
						value={eventFilter}
						onValueChange={setEventFilter}
					/>
					<FilterSelect
						placeholder="Date"
						options={DATES}
						value={dateFilter}
						onValueChange={setDateFilter}
					/>
					<Input
						placeholder="Search…"
						className="w-full sm:w-56"
						value={searchInput}
						onChange={(e) => setSearchInput(e.target.value)}
					/>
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
                  {storeEntries.map((entry) => (
                    <TableRow key={entry.id}>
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
