import { Suspense, type ReactNode } from "react";
import { LoadingState } from "@/components/ui/loading-state";
import { FeatureSplit } from "../ui/feature-split";

const loadingDocument = <LoadingState accessibilityLabel="Opening Knowledge document" />;

/** The list, document, and form each scroll their own content beneath fixed controls. */
export function KnowledgeReadingLayout({
  compact,
  detailOpen,
  catalog,
  detail,
}: {
  compact: boolean;
  detailOpen: boolean;
  catalog: ReactNode;
  detail: ReactNode;
}) {
  return (
    <FeatureSplit
      name="knowledge"
      listVisible={!compact || !detailOpen}
      detailVisible={!compact || detailOpen}
    >
      {catalog}
      {!compact || detailOpen ? <Suspense fallback={loadingDocument}>{detail}</Suspense> : null}
    </FeatureSplit>
  );
}
