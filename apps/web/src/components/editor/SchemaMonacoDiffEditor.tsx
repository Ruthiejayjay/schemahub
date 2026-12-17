'use client';

import { DiffEditor, type DiffOnMount } from '@monaco-editor/react';
import { useEffect, useRef } from 'react';
import { useTheme } from '@/components/theme/ThemeProvider';
import { Skeleton } from '@/components/ui';

type MonacoInstance = Parameters<DiffOnMount>[1];

interface SchemaMonacoDiffEditorProps {
  original: string;
  modified: string;
  height?: string;
  renderSideBySide?: boolean;
}

let diffThemesRegistered = false;

function ensureDiffThemes(monaco: MonacoInstance) {
  if (diffThemesRegistered) return;
  diffThemesRegistered = true;

  monaco.editor.defineTheme('schemahub-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: 'C84B24', fontStyle: 'bold' },
      { token: 'type.identifier', foreground: '141413', fontStyle: 'bold' },
      { token: 'string', foreground: '166534' },
      { token: 'comment', foreground: '7A7770', fontStyle: 'italic' },
    ],
    colors: {
      'editor.background': '#FBFBF9',
      'editor.foreground': '#141413',
      'editorLineNumber.foreground': '#7A7770',
      'diffEditor.insertedLineBackground': '#EAF6EE',
      'diffEditor.removedLineBackground': '#FCEBE9',
      'diffEditor.insertedTextBackground': '#16653425',
      'diffEditor.removedTextBackground': '#B4231825',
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
    ],
    colors: {
      'editor.background': '#141412',
      'editor.foreground': '#F3F2ED',
      'editorLineNumber.foreground': '#73716A',
      'diffEditor.insertedLineBackground': '#12261A',
      'diffEditor.removedLineBackground': '#2B1615',
      'diffEditor.insertedTextBackground': '#4ADE8030',
      'diffEditor.removedTextBackground': '#F0645A30',
    },
  });
}

export function SchemaMonacoDiffEditor({
  original,
  modified,
  height = '380px',
  renderSideBySide = true,
}: SchemaMonacoDiffEditorProps) {
  const { theme } = useTheme();
  const monacoRef = useRef<MonacoInstance | null>(null);
  const monacoTheme = theme === 'dark' ? 'schemahub-dark' : 'schemahub-light';

  const handleMount: DiffOnMount = (_editor, monaco) => {
    monacoRef.current = monaco;
    ensureDiffThemes(monaco);
    monaco.editor.setTheme(monacoTheme);
  };

  useEffect(() => {
    if (monacoRef.current) {
      monacoRef.current.editor.setTheme(monacoTheme);
    }
  }, [monacoTheme]);

  return (
    <DiffEditor
      height={height}
      language="graphql"
      original={original}
      modified={modified}
      theme={monacoTheme}
      onMount={handleMount}
      loading={
        <div className="p-4 space-y-2 bg-code">
          <Skeleton className="h-4 w-56" />
          <Skeleton className="h-4 w-72" />
        </div>
      }
      options={{
        readOnly: true,
        renderSideBySide,
        fontFamily: "var(--font-ibm-plex-mono), 'IBM Plex Mono', monospace",
        fontSize: 12,
        lineHeight: 19,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        automaticLayout: true,
      }}
    />
  );
}