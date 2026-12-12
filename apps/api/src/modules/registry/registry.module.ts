import { Module } from '@nestjs/common';
import {
  ProjectRegistryResolver,
  RegistryResolver,
} from './registry.resolver';
import { RegistryService } from './registry.service';

@Module({
  providers: [RegistryService, RegistryResolver, ProjectRegistryResolver],
  exports: [RegistryService],
})
export class RegistryModule {}