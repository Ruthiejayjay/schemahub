'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { ThemeToggle } from '@/components/theme/ThemeToggle';
import {
  AstChangeRow,
  Button,
  FieldLabel,
  Input,
  Panel,
  PanelHeader,
  StatusTag,
  type AstChangeItem,
} from '@/components/ui';
import { useAuth } from './AuthProvider';

interface AuthScreenProps {
  mode: 'login' | 'register';
}

const PREVIEW_CHECK_ROWS: AstChangeItem[] = [
  {
    criticality: 'BREAKING',
    code: 'FIELD_REMOVED',
    path: 'Payment.amountCents',
    message: 'Field amountCents was removed from type Payment.',
  },
  {
    criticality: 'BREAKING',
    code: 'INPUT_FIELD_TYPE_CHANGED',
    path: 'CreatePaymentInput.phone',
    message: 'Input field phone changed from String to String!.',
  },
  {
    criticality: 'SAFE',
    code: 'FIELD_ADDED',
    path: 'Customer.nickname',
    message: 'Nullable field nickname: String was added to type Customer.',
  },
];

const DEMO_ADMIN_EMAIL =
  process.env.NEXT_PUBLIC_DEMO_ADMIN_EMAIL ?? 'admin@acme-fintech.dev';
const DEMO_ADMIN_PASSWORD =
  process.env.NEXT_PUBLIC_DEMO_ADMIN_PASSWORD ?? 'SchemaHubDemo2026!';

export function AuthScreen({ mode }: AuthScreenProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { status, organizations, login, register } = useAuth();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const nextUrl = searchParams.get('next');

  const routeAfterAuth = (orgs: Array<{ slug: string }>) => {
    if (nextUrl && nextUrl.startsWith('/')) {
      router.replace(nextUrl);
      return;
    }
    if (orgs.length > 0) {
      router.replace(`/orgs/${orgs[0].slug}`);
      return;
    }
    router.replace('/onboarding');
  };

  useEffect(() => {
    if (status === 'authenticated') {
      routeAfterAuth(organizations);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const orgs =
        mode === 'login'
          ? await login({ email: email.trim(), password })
          : await register({
              name: name.trim(),
              email: email.trim(),
              password,
            });
      routeAfterAuth(orgs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDemoLogin() {
    setError(null);
    setSubmitting(true);
    try {
      const orgs = await login({
        email: DEMO_ADMIN_EMAIL,
        password: DEMO_ADMIN_PASSWORD,
      });
      routeAfterAuth(orgs);
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} (Run the demo seed in Milestone 6 or register a new account.)`
          : 'Demo login unavailable.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-canvas text-foreground grid lg:grid-cols-12">
      {/* Left column: Operational AST Pre-Merge Check preview */}
      <section className="hidden lg:flex lg:col-span-7 flex-col justify-between border-r border-border bg-sidebar p-10">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-[4px] bg-brand font-mono text-xs font-bold text-white">
            SH
          </div>
          <span className="text-[15px] font-semibold tracking-tight">
            SchemaHub
          </span>
          <span className="font-mono text-[11px] text-muted">
            / registry &amp; governance
          </span>
        </div>

        <div className="max-w-xl space-y-6">
          <div className="space-y-2">
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-brand">
              AST Pre-Merge Safety Gate
            </div>
            <h1 className="text-[28px] font-semibold leading-tight tracking-tight text-foreground">
              Catch breaking GraphQL changes before they reach production clients.
            </h1>
            <p className="text-[13px] leading-relaxed text-secondary">
              Immutable schema versions, 18-rule AST diff classification, admin
              approval proposals with staleness guards, and HMAC-SHA256 signed
              webhooks.
            </p>
          </div>

          <Panel>
            <PanelHeader
              eyebrow="CI Check Result"
              title="payments-graph: v14 vs candidate PR #42"
              actions={<StatusTag variant="breaking">2 breaking · blocked</StatusTag>}
            />
            <div>
              {PREVIEW_CHECK_ROWS.map((row) => (
                <AstChangeRow key={`${row.code}-${row.path}`} change={row} />
              ))}
            </div>
            <div className="flex items-center justify-between border-t border-border bg-code px-3 py-2 font-mono text-[11px] text-muted rounded-b-[5px]">
              <span>POST /api/v1/projects/payments-graph/checks</span>
              <span>exit 1 · 18 rules evaluated</span>
            </div>
          </Panel>
        </div>

        <div className="flex items-center justify-between border-t border-border pt-4 font-mono text-[11px] text-muted">
          <span>Format: GRAPHQL_SDL</span>
          <span>15m JWT · HttpOnly Rotated Refresh</span>
        </div>
      </section>

      {/* Right column: Auth form */}
      <section className="lg:col-span-5 flex flex-col justify-between p-6 sm:p-10">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 lg:hidden">
            <div className="flex h-6 w-6 items-center justify-center rounded-[4px] bg-brand font-mono text-[11px] font-bold text-white">
              SH
            </div>
            <span className="text-sm font-semibold">SchemaHub</span>
          </div>
          <div className="ml-auto">
            <ThemeToggle showLabel />
          </div>
        </div>

        <div className="mx-auto w-full max-w-sm space-y-6">
          <div className="space-y-1">
            <h2 className="text-[20px] font-semibold tracking-tight text-foreground">
              {mode === 'login' ? 'Sign in to SchemaHub' : 'Create your account'}
            </h2>
            <p className="text-xs text-secondary">
              {mode === 'login'
                ? 'Access your organization graphs, proposals, and webhook logs.'
                : 'Start a workspace and publish your first GraphQL schema.'}
            </p>
          </div>

          {/* Mode tabs */}
          <div className="grid grid-cols-2 rounded-[4px] border border-border bg-sidebar p-0.5">
            <Link
              href="/login"
              className={`rounded-[3px] py-1.5 text-center text-xs font-medium transition-colors ${
                mode === 'login'
                  ? 'bg-card text-foreground border border-border'
                  : 'text-secondary hover:text-foreground'
              }`}
            >
              Sign In
            </Link>
            <Link
              href="/register"
              className={`rounded-[3px] py-1.5 text-center text-xs font-medium transition-colors ${
                mode === 'register'
                  ? 'bg-card text-foreground border border-border'
                  : 'text-secondary hover:text-foreground'
              }`}
            >
              Create Account
            </Link>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <FieldLabel htmlFor="name">Full Name</FieldLabel>
                <Input
                  id="name"
                  type="text"
                  autoComplete="name"
                  required
                  minLength={2}
                  placeholder="Ada Lovelace"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
            )}

            <div>
              <FieldLabel htmlFor="email">Work Email</FieldLabel>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                required
                placeholder="you@company.dev"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div>
              <FieldLabel htmlFor="password">Password</FieldLabel>
              <Input
                id="password"
                type="password"
                autoComplete={
                  mode === 'login' ? 'current-password' : 'new-password'
                }
                required
                minLength={8}
                placeholder="Minimum 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            {error && (
              <div className="rounded-[4px] border border-breaking/30 bg-breaking-bg px-3 py-2 text-xs text-breaking">
                {error}
              </div>
            )}

            <Button
              type="submit"
              variant="primary"
              loading={submitting}
              className="w-full h-9"
            >
              {mode === 'login' ? 'Sign In' : 'Create Account'}
            </Button>
          </form>

          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-border" />
            </div>
            <div className="relative flex justify-center">
              <span className="bg-canvas px-2 font-mono text-[10px] uppercase tracking-wider text-muted">
                Demo Workspace
              </span>
            </div>
          </div>

          <Button
            type="button"
            variant="secondary"
            loading={submitting}
            onClick={handleDemoLogin}
            className="w-full h-9"
          >
            Continue with Demo Admin
          </Button>
        </div>

        <div className="text-center font-mono text-[11px] text-muted">
          GraphQL Schema Registry · v1
        </div>
      </section>
    </div>
  );
}