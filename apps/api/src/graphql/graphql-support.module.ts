import { Global, Module } from '@nestjs/common';
import { DataLoaderFactory } from './dataloaders.factory';

@Global()
@Module({
  providers: [DataLoaderFactory],
  exports: [DataLoaderFactory],
})
export class GraphqlSupportModule {}
