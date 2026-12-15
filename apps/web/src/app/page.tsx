import { listSupportedFormats } from "@schemahub/schema-engine";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import {
  AstChangeRow,
  Button,
  Panel,
  PanelBody,
  PanelHeader,
  StatusTag,
  type AstChangeItem,
} from "@/components/ui";

const SAMPLE_CHANGES: AstChangeItem[] = [
  {
    criticality: "BREAKING",
    code: "FIELD_REMOVED",
    path: "Payment.amountCents",
    message: "Field amountCents was removed from object type Payment.",
  },
  {
    criticality: "DANGEROUS",
    code: "ENUM_VALUE_ADDED",
    path: "OrderStatus.REFUNDED",
    message: "Enum value REFUNDED was added to OrderStatus.",
  },
  {
    criticality: "SAFE",
    code: "FIELD_ADDED",
    path: "Customer.nickname",
    message: "Nullable field nickname: String was added to Customer.",
  },
];

export default function HomePage() {
  const formats = listSupportedFormats();

  return (
    <main className="min-h-screen bg-canvas p-8">
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="flex items-center justify-between border-b border-border pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-7 w-7 items-center justify-center rounded-[4px] bg-brand font-mono text-xs font-bold text-white">
              SH
            </div>
            <div>
              <h1 className="text-[20px] font-semibold tracking-tight text-foreground">
                SchemaHub Design Tokens
              </h1>
              <p className="font-mono text-[11px] text-muted">
                Formats: {formats.join(", ")}
              </p>
            </div>
          </div>
          <ThemeToggle showLabel />
        </div>
        <Panel>
          <PanelHeader
            eyebrow="Controls & Tags"
            title="Primary Actions and Status Palette"
            actions={
              <StatusTag variant="safe" dot>
                v14 live
              </StatusTag>
            }
          />
          <PanelBody className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary">Publish Version</Button>
              <Button variant="secondary">Open Proposal</Button>
              <Button variant="ghost">Cancel</Button>
              <Button variant="danger">Revoke Key</Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusTag variant="breaking">BREAKING</StatusTag>
              <StatusTag variant="dangerous">STALE</StatusTag>
              <StatusTag variant="safe">SUCCEEDED</StatusTag>
              <StatusTag variant="brand">ADMIN</StatusTag>
              <StatusTag variant="neutral">GRAPHQL_SDL</StatusTag>
            </div>
          </PanelBody>
        </Panel>
        <Panel>
          <PanelHeader
            eyebrow="AST Diff Inspector"
            title="Component / AST Change Row"
            muted
          />
          <div>
            {SAMPLE_CHANGES.map((change) => (
              <AstChangeRow
                key={`${change.code}-${change.path}`}
                change={change}
              />
            ))}
          </div>
        </Panel>
      </div>
    </main>
  );
}
