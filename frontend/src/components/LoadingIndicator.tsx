export function LoadingIndicator({ kind }: { kind: "document" | "ai" }) {
  return kind === "document" ? (
    <span aria-hidden="true" className="jurisia-document-loader shrink-0" />
  ) : (
    <span aria-hidden="true" className="jurisia-ai-loader inline-flex items-center gap-1 shrink-0">
      <span /><span /><span />
    </span>
  );
}