import { Module } from "@nestjs/common";
import { ProjectsService } from "./projects.service";
import {
  OrganizationProjectsResolver,
  ProjectsResolver,
} from "./projects.resolver";

@Module({
  providers: [ProjectsService, ProjectsResolver, OrganizationProjectsResolver],
  exports: [ProjectsService],
})
export class ProjectsModule {}
