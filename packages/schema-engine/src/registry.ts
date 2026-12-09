import type { SchemaAdapter, SchemaFormat } from './types';

const adapters = new Map<SchemaFormat, SchemaAdapter>();

export function registerSchemaAdapter(adapter: SchemaAdapter): void {
  adapters.set(adapter.format, adapter);
}

export function getSchemaAdapter(format: SchemaFormat): SchemaAdapter {
  const adapter = adapters.get(format);
  if (!adapter) {
    throw new Error(
      `Schema format "${format}" is not registered yet. Supported formats: ${[...adapters.keys()].join(', ') || 'none'}`,
    );
  }
  return adapter;
}

export function listSupportedFormats(): SchemaFormat[] {
  return [...adapters.keys()];
}
