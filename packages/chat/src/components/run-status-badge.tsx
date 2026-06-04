import { Badge } from "@/components/ui/badge";
import type { RunStatus } from "@/lib/demo-data";

/**
 * Normalize a backend run status string into the display `RunStatus` union.
 * Shared by the Start page, the Runs list, and the Run Review page so the
 * status → badge mapping lives in exactly one place.
 */
export function mapRunStatus(status: string): RunStatus {
	if (status === "awaiting_approval" || status === "awaiting approval")
		return "awaiting approval";
	if (status === "pr_opened" || status === "pr_created" || status === "PR opened")
		return "PR opened";
	if (status === "running") return "running";
	if (status === "passed") return "passed";
	if (status === "failed" || status === "discarded") return "failed";
	if (status === "completed" || status === "approved") return "completed";
	return "completed";
}

/** Render a `RunStatus` as a themed badge (destructive / outline / success). */
export function RunStatusBadge({ status }: { status: RunStatus }) {
	if (status === "failed") return <Badge variant="destructive">{status}</Badge>;
	if (status === "running" || status === "awaiting approval")
		return <Badge variant="outline">{status}</Badge>;
	return (
		<Badge variant="secondary" className="text-emerald-500">
			{status}
		</Badge>
	);
}
