import type { Metadata } from 'next';
import { Geist, JetBrains_Mono } from 'next/font/google';
import type { ReactNode } from 'react';
import './globals.css';

const geist = Geist({
  subsets: ['latin'],
  variable: '--font-geist',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-jetbrains-mono',
});

export const metadata: Metadata = {
  title: 'SchemaHub — GraphQL Schema Registry & Breaking-Change Gate',
  description:
    'Collaborative GraphQL Schema Registry, AST breaking-change gate, auto-generated API docs, and signed webhooks.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} ${jetbrainsMono.variable}`}>
      <body className="font-sans antialiased min-h-screen bg-canvas text-foreground">
        {children}
      </body>
    </html>
  );
}
