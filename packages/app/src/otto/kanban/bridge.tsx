import { lazy, Suspense } from "react";
import type { KanbanPageProps } from "@getpaseo/plugin/client/otto-kanban";
import { LoadingState } from "@/components/ui/loading-state";

const Page = lazy(async () => ({ default: (await import("./page")).KanbanPage }));
const Failure = lazy(async () => ({ default: (await import("./page")).KanbanFailure }));
const loading = <LoadingState accessibilityLabel="Loading Kanban" />;

export function KanbanStatus({ error, retry }: { error?: string; retry?(): void }) {
  if (!error) return loading;
  return (
    <Suspense fallback={loading}>
      <Failure error={error} retry={retry} />
    </Suspense>
  );
}

export function KanbanPage(props: KanbanPageProps) {
  return (
    <Suspense fallback={loading}>
      <Page {...props} />
    </Suspense>
  );
}
