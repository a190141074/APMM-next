import { UiPreviewPage } from "./UiPreviewPage";

export function DebugPage({ onOpenMarket }: { onOpenMarket: () => void }) {
  return <UiPreviewPage onOpenMarket={onOpenMarket} />;
}
