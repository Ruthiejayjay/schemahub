import { Module } from "@nestjs/common";
import {
  OrganizationMemberResolver,
  OrganizationsResolver,
} from "./organizations.resolver";
import { OrganizationsService } from "./organizations.service";

@Module({
  providers: [
    OrganizationsService,
    OrganizationsResolver,
    OrganizationMemberResolver,
  ],
  exports: [OrganizationsService],
})
export class OrganizationsModule {}
