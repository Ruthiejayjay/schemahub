import {
  buildSchema,
  graphql,
  isEnumType,
  isListType,
  isNonNullType,
  isObjectType,
  isScalarType,
  type GraphQLOutputType,
} from 'graphql';

function mockValueForType(
  type: GraphQLOutputType,
  fieldName: string,
  depth = 0,
): unknown {
  if (isNonNullType(type)) {
    return mockValueForType(type.ofType, fieldName, depth);
  }
  if (isListType(type)) {
    if (depth > 2) return [];
    return [mockValueForType(type.ofType, fieldName, depth + 1)];
  }
  if (isEnumType(type)) {
    return type.getValues()[0]?.value ?? null;
  }
  if (isScalarType(type)) {
    switch (type.name) {
      case 'ID':
        return `${fieldName}_0195a8f0`;
      case 'Int':
        return fieldName.toLowerCase().includes('amount') ? 4500 : 42;
      case 'Float':
        return 99.95;
      case 'Boolean':
        return true;
      case 'String':
      default:
        if (fieldName.toLowerCase().includes('email')) return 'ada@acme-fintech.dev';
        if (fieldName.toLowerCase().includes('currency')) return 'USD';
        if (fieldName.toLowerCase().includes('at')) return '2026-12-17T12:00:00Z';
        return `sample_${fieldName}`;
    }
  }
  if (isObjectType(type)) {
    if (depth > 3) return {};
    const fields = type.getFields();
    const obj: Record<string, unknown> = {};
    for (const [name, field] of Object.entries(fields)) {
      obj[name] = () => mockValueForType(field.type, name, depth + 1);
    }
    return obj;
  }
  return null;
}

export interface SandboxExecutionResult {
  status: string;
  durationMs: number;
  body: string;
  isError: boolean;
}

export async function runMockGraphQL(
  sdl: string,
  query: string,
  variablesJson: string,
): Promise<SandboxExecutionResult> {
  const start = performance.now();
  try {
    const variables = variablesJson.trim() ? JSON.parse(variablesJson) : undefined;
    const schema = buildSchema(sdl);
    const rootValue: Record<string, () => unknown> = {};

    const attachRoot = (rootType: ReturnType<typeof schema.getQueryType>) => {
      if (!rootType) return;
      for (const [name, field] of Object.entries(rootType.getFields())) {
        rootValue[name] = () => mockValueForType(field.type, name, 0);
      }
    };

    attachRoot(schema.getQueryType());
    attachRoot(schema.getMutationType());

    const result = await graphql({
      schema,
      source: query,
      rootValue,
      variableValues: variables,
    });

    return {
      status: result.errors?.length ? 'MOCK · 200 (errors)' : 'MOCK · 200 OK',
      durationMs: Math.round(performance.now() - start),
      body: JSON.stringify(result, null, 2),
      isError: Boolean(result.errors?.length),
    };
  } catch (err) {
    return {
      status: 'MOCK · ERROR',
      durationMs: Math.round(performance.now() - start),
      body: JSON.stringify(
        { error: err instanceof Error ? err.message : 'Execution failed' },
        null,
        2,
      ),
      isError: true,
    };
  }
}

export async function runLiveGraphQL(
  endpointUrl: string,
  query: string,
  variablesJson: string,
  headersJson: string,
): Promise<SandboxExecutionResult> {
  const start = performance.now();
  try {
    const variables = variablesJson.trim() ? JSON.parse(variablesJson) : undefined;
    const extraHeaders = headersJson.trim()
      ? (JSON.parse(headersJson) as Record<string, string>)
      : {};

    const res = await fetch(endpointUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...extraHeaders,
      },
      body: JSON.stringify({ query, variables }),
    });

    const text = await res.text();
    let formatted = text;
    try {
      formatted = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      // Keep raw response if not JSON
    }

    return {
      status: `HTTP ${res.status}`,
      durationMs: Math.round(performance.now() - start),
      body: formatted,
      isError: !res.ok,
    };
  } catch (err) {
    return {
      status: 'NETWORK ERROR',
      durationMs: Math.round(performance.now() - start),
      body: JSON.stringify(
        {
          error:
            err instanceof Error
              ? err.message
              : 'Request failed (check CORS or endpoint URL).',
        },
        null,
        2,
      ),
      isError: true,
    };
  }
}