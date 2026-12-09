import type { Request, Response } from 'express';
import type { AuthUser } from '../common/auth/auth.types';
import type { DataLoaders } from './dataloaders.factory';

export interface GqlContext {
  req: Request & { user?: AuthUser };
  res: Response;
  loaders: DataLoaders;
  user?: AuthUser;
  connectionParams?: Record<string, unknown>;
}
