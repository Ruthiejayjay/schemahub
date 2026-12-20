'use client';

import Editor, { type OnMount } from '@monaco-editor/react';
import type {
  LintDiagnostic,
  ValidationErrorDetail,
} from '@schemahub/schema-engine';
import { useEffect, useRef } from 'react';
import { useTheme } from '@/components/theme/ThemeProvider';
import { Skeleton } from '@/components/ui';

type EditorInstance = Parameters<OnMount>[0];
type MonacoInstance = Parameters<OnMount>[1];

export interface EditorLocation {
  line: number;
  column: number;
  nonce: number;
}

interface SchemaMonacoEditorProps {
  value: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  validationErrors?: ValidationErrorDetail[];
  lintDiagnostics?: LintDiagnostic[];
  jumpTo?: EditorLocation | null;
  height?: string;
}

let themesRegistered = false;

function registerSchemaHubThemes(monaco: MonacoInstance) {
  if (themesRegistered) return;
  themesRegistered = true;

  monaco.editor.defineTheme('schemahub-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: 'C84B24', fontStyle: 'bold' },
      { token: 'type.identifier', foreground: '141413', fontStyle: 'bold' },
      { token: 'string', foreground: '166534' },
      { token: 'comment', foreground: '7A7770', fontStyle: 'italic' },
      { token: 'number', foreground: '9A5708' },
    ],
    colors: {
      'editor.background': '#FBFBF9',
      'editor.foreground': '#141413',
      'editorLineNumber.foreground': '#7A7770',
      'editorLineNumber.activeForeground': '#141413',
      'editor.lineHighlightBackground': '#F1EFEA',
      'editor.selectionBackground': '#F7E8E1',
      'editorGutter.background': '#FBFBF9',
      'editorCursor.foreground': '#C84B24',
      'editorIndentGuide.background': '#EAE7DF',
    },
  });

  monaco.editor.defineTheme('schemahub-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: 'E06238', fontStyle: 'bold' },
      { token: 'type.identifier', foreground: 'F3F2ED', fontStyle: 'bold' },
      { token: 'string', foreground: '4ADE80' },
      { token: 'comment', foreground: '73716A', fontStyle: 'italic' },
      { token: 'number', foreground: 'E5A235' },
    ],
    colors: {
      'editor.background': '#141412',
      'editor.foreground': '#F3F2ED',
      'editorLineNumber.foreground': '#73716A',
      'editorLineNumber.activeForeground': '#F3F2ED',
      'editor.lineHighlightBackground': '#232320',
      'editor.selectionBackground': '#2C1A13',
      'editorGutter.background': '#141412',
      'editorCursor.foreground': '#E06238',
      'editorIndentGuide.background': '#22221F',
    },
  });
}

export function SchemaMonacoEditor({
  value,
  onChange,
  readOnly = false,
  validationErrors = [],
  lintDiagnostics = [],
  jumpTo,
  height = '100%',
}: SchemaMonacoEditorProps) {
  const { theme } = useTheme();
  const editorRef = useRef<EditorInstance | null>(null);
  const monacoRef = useRef<MonacoInstance | null>(null);

  const monacoTheme = theme === 'dark' ? 'schemahub-dark' : 'schemahub-light';

  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    registerSchemaHubThemes(monaco);
    monaco.editor.setTheme(monacoTheme);
  };

  // Sync theme changes
  useEffect(() => {
    if (monacoRef.current) {
      monacoRef.current.editor.setTheme(monacoTheme);
    }
  }, [monacoTheme]);

  // Sync syntax & lint markers into Monaco squiggles
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;

    const model = editor.getModel();
    if (!model) return;

    const markers = [
      ...validationErrors.map((err) => ({
        severity: monaco.MarkerSeverity.Error,
        message: err.message,
        startLineNumber: err.line ?? 1,
        startColumn: err.column ?? 1,
        endLineNumber: err.line ?? 1,
        endColumn: (err.column ?? 1) + 1,
        source: 'graphql-syntax',
      })),
      ...lintDiagnostics.map((diag) => ({
        severity:
          diag.severity === 'ERROR'
            ? monaco.MarkerSeverity.Error
            : monaco.MarkerSeverity.Warning,
        message: `[${diag.rule}] ${diag.message}`,
        startLineNumber: diag.line,
        startColumn: diag.column,
        endLineNumber: diag.endLine ?? diag.line,
        endColumn: diag.endColumn ?? diag.column + 1,
        source: 'schemahub-lint',
      })),
    ];

    monaco.editor.setModelMarkers(model, 'schemahub', markers);
  }, [validationErrors, lintDiagnostics, value]);

  // Jump cursor when user clicks a diagnostic in the footer
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !jumpTo) return;
    editor.revealLineInCenter(jumpTo.line);
    editor.setPosition({
      lineNumber: jumpTo.line,
      column: jumpTo.column,
    });
    editor.focus();
  }, [jumpTo]);

  return (
    <Editor
      height={height}
      defaultLanguage="graphql"
      value={value}
      theme={monacoTheme}
      onMount={handleMount}
      onChange={(next) => onChange?.(next ?? '')}
      loading={
        <div className="h-full w-full bg-code p-4 space-y-2">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-4 w-72" />
          <Skeleton className="h-4 w-60" />
        </div>
      }
      options={{
        readOnly,
        fontFamily: "var(--font-ibm-plex-mono), 'IBM Plex Mono', monospace",
        fontSize: 13,
        lineHeight: 20,
        tabSize: 2,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        renderLineHighlight: 'line',
        padding: { top: 12, bottom: 12 },
        automaticLayout: true,
        wordWrap: 'off',
      }}
    />
  );
}