import { Suspense } from 'react';
import { AuthScreen } from '@/components/auth/AuthScreen';

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
      <AuthScreen mode="login" />
    </Suspense>
  );
}