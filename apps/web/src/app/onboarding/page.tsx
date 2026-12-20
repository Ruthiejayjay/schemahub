"use client";

import { getSchemaAdapter } from "@schemahub/schema-engine";
import { Check } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import { useMutation } from "urql";
import { useAuth } from "@/components/auth/AuthProvider";
import { RequireAuth } from "@/components/auth/RequireAuth";
import { cn } from "@/components/lib/cn";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import {
  Button,
  FieldLabel,
  Input,
  Panel,
  PanelBody,
  PanelHeader,
  StatusTag,
  Textarea,
  Toggle,
} from "@/components/ui";
import { extractGraphQLErrorMessage } from "@/lib/graphql/auth";
import {
  CREATE_ORGANIZATION_MUTATION,
  CREATE_PROJECT_MUTATION,
  PUBLISH_SCHEMA_MUTATION,
  toSlug,
} from "@/lib/graphql/org";

const STARTER_SDL = `"""
Payment lifecycle status across checkout and settlement.
"""
enum PaymentStatus {
  PENDING
  CAPTURED
  FAILED
}

"""
Customer account holding payment methods and ledger references.
"""
type Customer {
  id: ID!
  email: String!
  createdAt: String!
}

"""
Immutable payment transaction record.
"""
type Payment {
  id: ID!
  amountCents: Int!
  currency: String!
  status: PaymentStatus!
  customer: Customer!
}

input CreatePaymentInput {
  customerId: ID!
  amountCents: Int!
  currency: String!
}

type Query {
  payment(id: ID!): Payment
  customer(id: ID!): Customer
}

type Mutation {
  createPayment(input: CreatePaymentInput!): Payment!
}
`;

export default function OnboardingPage() {
  return (
    <RequireAuth>
      <OnboardingFlow />
    </RequireAuth>
  );
}

function OnboardingFlow() {
  const router = useRouter();
  const { organizations, refreshOrganizations } = useAuth();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [error, setError] = useState<string | null>(null);

  // Step 1 state
  const [orgName, setOrgName] = useState("");
  const [orgSlug, setOrgSlug] = useState("");
  const [createdOrg, setCreatedOrg] = useState<{
    id: string;
    name: string;
    slug: string;
  } | null>(null);

  // Step 2 state
  const [projectName, setProjectName] = useState("Payments Graph");
  const [projectSlug, setProjectSlug] = useState("payments-graph");
  const [projectDescription, setProjectDescription] = useState(
    "Core payments and customer checkout GraphQL API.",
  );
  const [requireBreaking, setRequireBreaking] = useState(true);
  const [requireDangerous, setRequireDangerous] = useState(false);
  const [createdProject, setCreatedProject] = useState<{
    id: string;
    slug: string;
  } | null>(null);

  const [sdl, setSdl] = useState(STARTER_SDL);

  const [{ fetching: creatingOrg }, createOrg] = useMutation(
    CREATE_ORGANIZATION_MUTATION,
  );
  const [{ fetching: creatingProject }, createProject] = useMutation(
    CREATE_PROJECT_MUTATION,
  );
  const [{ fetching: publishing }, publishSchema] = useMutation(
    PUBLISH_SCHEMA_MUTATION,
  );

  const sdlPreview = useMemo(() => {
    const adapter = getSchemaAdapter("GRAPHQL_SDL");
    const validation = adapter.validate(sdl);
    const lint = validation.valid ? adapter.lint(sdl) : [];
    return { validation, lint };
  }, [sdl]);

  async function handleCreateOrg(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await createOrg({
      input: {
        name: orgName.trim(),
        slug: orgSlug.trim() || undefined,
      },
    });
    if (res.error || !res.data?.createOrganization) {
      setError(
        extractGraphQLErrorMessage(res.error, "Could not create organization."),
      );
      return;
    }
    setCreatedOrg(res.data.createOrganization);
    await refreshOrganizations();
    setStep(2);
  }

  async function handleCreateProject(e: FormEvent) {
    e.preventDefault();
    if (!createdOrg) return;
    setError(null);

    const res = await createProject({
      organizationId: createdOrg.id,
      input: {
        name: projectName.trim(),
        slug: projectSlug.trim() || undefined,
        schemaFormat: "GRAPHQL_SDL",
        description: projectDescription.trim() || undefined,
        governancePolicy: {
          requireApprovalForBreaking: requireBreaking,
          requireApprovalForDangerous: requireDangerous,
        },
      },
    });

    if (res.error || !res.data?.createProject) {
      setError(
        extractGraphQLErrorMessage(
          res.error,
          "Could not create graph project.",
        ),
      );
      return;
    }

    setCreatedProject(res.data.createProject);
    await refreshOrganizations();
    setStep(3);
  }

  async function handlePublishInitial(e: FormEvent) {
    e.preventDefault();
    if (!createdOrg || !createdProject) return;
    setError(null);

    const res = await publishSchema({
      projectId: createdProject.id,
      input: {
        sdl,
        commitMessage: "Initial v1 GraphQL schema",
      },
    });

    if (res.error) {
      setError(
        extractGraphQLErrorMessage(
          res.error,
          "Failed to publish initial v1 SDL.",
        ),
      );
      return;
    }

    router.replace(`/orgs/${createdOrg.slug}`);
  }

  const steps = [
    { num: 1 as const, label: "01 Organization" },
    { num: 2 as const, label: "02 First Graph & Policy" },
    { num: 3 as const, label: "03 Publish Initial v1 SDL" },
  ];

  return (
    <div className="min-h-screen bg-canvas text-foreground">
      <header className="flex h-14 items-center justify-between border-b border-border bg-card px-6">
        <div className="flex items-center gap-2.5">
          <span className="flex h-6 w-6 items-center justify-center rounded-[4px] bg-brand font-mono text-[11px] font-bold text-white">
            SH
          </span>
          <span className="text-[14px] font-semibold">SchemaHub</span>
          <span className="font-mono text-xs text-muted">
            / workspace setup
          </span>
        </div>
        <div className="flex items-center gap-3">
          {organizations.length > 0 && (
            <Link
              href={`/orgs/${organizations[0].slug}`}
              className="text-xs text-secondary hover:text-foreground"
            >
              Back to {organizations[0].name}
            </Link>
          )}
          <ThemeToggle />
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-10 space-y-6">
        <div className="space-y-1">
          <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-brand">
            Workspace Onboarding
          </div>
          <h1 className="text-[20px] font-semibold tracking-tight">
            Set up your organization and first GraphQL registry
          </h1>
        </div>

        <div className="grid grid-cols-3 border border-border rounded-[6px] bg-card divide-x divide-border">
          {steps.map((item) => {
            const done = step > item.num;
            const active = step === item.num;
            return (
              <div
                key={item.num}
                className={cn(
                  "flex items-center justify-between px-4 py-3 font-mono text-xs",
                  active && "bg-sidebar text-foreground font-semibold",
                  !active && "text-muted",
                )}
              >
                <span>{item.label}</span>
                {done && <Check className="h-3.5 w-3.5 text-safe" />}
              </div>
            );
          })}
        </div>

        {error && (
          <div className="rounded-[4px] border border-breaking/30 bg-breaking-bg px-3 py-2 text-xs text-breaking">
            {error}
          </div>
        )}

        {step === 1 && (
          <Panel>
            <PanelHeader
              eyebrow="Step 01"
              title="Create Organization"
              subtitle="Isolated tenant for your graphs, team RBAC roles, API keys, and audit logs."
            />
            <PanelBody>
              <form onSubmit={handleCreateOrg} className="space-y-4">
                <div>
                  <FieldLabel htmlFor="org-name">Organization Name</FieldLabel>
                  <Input
                    id="org-name"
                    required
                    minLength={2}
                    placeholder="Acme Fintech"
                    value={orgName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setOrgName(val);
                      setOrgSlug(toSlug(val));
                    }}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="org-slug">URL Slug</FieldLabel>
                  <Input
                    id="org-slug"
                    required
                    placeholder="acme-fintech"
                    className="font-mono"
                    value={orgSlug}
                    onChange={(e) => setOrgSlug(toSlug(e.target.value))}
                  />
                </div>
                <div className="flex justify-end pt-2">
                  <Button type="submit" variant="primary" loading={creatingOrg}>
                    Continue to First Graph
                  </Button>
                </div>
              </form>
            </PanelBody>
          </Panel>
        )}

        {step === 2 && (
          <Panel>
            <PanelHeader
              eyebrow="Step 02"
              title="Create First Graph & Governance Policy"
              subtitle={`Creating project inside ${createdOrg?.name} (${createdOrg?.slug}).`}
            />
            <PanelBody>
              <form onSubmit={handleCreateProject} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <FieldLabel htmlFor="proj-name">Graph Name</FieldLabel>
                    <Input
                      id="proj-name"
                      required
                      value={projectName}
                      onChange={(e) => {
                        setProjectName(e.target.value);
                        setProjectSlug(toSlug(e.target.value));
                      }}
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor="proj-slug">Project Slug</FieldLabel>
                    <Input
                      id="proj-slug"
                      required
                      className="font-mono"
                      value={projectSlug}
                      onChange={(e) => setProjectSlug(toSlug(e.target.value))}
                    />
                  </div>
                </div>

                <div>
                  <FieldLabel htmlFor="proj-desc">Description</FieldLabel>
                  <Input
                    id="proj-desc"
                    value={projectDescription}
                    onChange={(e) => setProjectDescription(e.target.value)}
                  />
                </div>

                <div className="rounded-[4px] border border-border bg-sidebar/50 p-3 space-y-3">
                  <Toggle
                    checked={requireBreaking}
                    onChange={setRequireBreaking}
                    label="Require Admin approval for BREAKING changes"
                    description="Blocks direct publishes that remove fields, narrow inputs, or drop enum values."
                  />
                  <div className="border-t border-border-subtle pt-3">
                    <Toggle
                      checked={requireDangerous}
                      onChange={setRequireDangerous}
                      label="Require Admin approval for DANGEROUS changes"
                      description="Also gates new enum values, changed defaults, and newly deprecated fields."
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <Button
                    type="submit"
                    variant="primary"
                    loading={creatingProject}
                  >
                    Continue to Initial SDL
                  </Button>
                </div>
              </form>
            </PanelBody>
          </Panel>
        )}
        {step === 3 && (
          <Panel>
            <PanelHeader
              eyebrow="Step 03"
              title="Publish Initial v1 GraphQL SDL"
              subtitle="Validate your baseline contract and record immutable version v1."
              actions={
                sdlPreview.validation.valid ? (
                  <StatusTag variant="safe">
                    valid · {sdlPreview.lint.length} lint notes
                  </StatusTag>
                ) : (
                  <StatusTag variant="breaking">syntax error</StatusTag>
                )
              }
            />
            <PanelBody>
              <form onSubmit={handlePublishInitial} className="space-y-4">
                <Textarea
                  value={sdl}
                  onChange={(e) => setSdl(e.target.value)}
                  rows={16}
                  spellCheck={false}
                  className="font-mono text-xs bg-code"
                />

                {!sdlPreview.validation.valid && (
                  <div className="rounded-[4px] border border-breaking/30 bg-breaking-bg px-3 py-2 font-mono text-xs text-breaking">
                    {sdlPreview.validation.errors[0]?.message}
                  </div>
                )}

                <div className="flex items-center justify-between pt-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() =>
                      createdOrg && router.replace(`/orgs/${createdOrg.slug}`)
                    }
                  >
                    Skip for now
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={!sdlPreview.validation.valid}
                    loading={publishing}
                  >
                    Publish Initial v1 SDL
                  </Button>
                </div>
              </form>
            </PanelBody>
          </Panel>
        )}
      </main>
    </div>
  );
}
