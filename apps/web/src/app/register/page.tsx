import { Suspense } from 'react';
import { AuthScreen } from '@/components/auth/AuthScreen';

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
      <AuthScreen mode="register" />
    </Suspense>
  );
}