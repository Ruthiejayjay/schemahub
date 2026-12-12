import { Field, ID, InputType, Int, ObjectType } from '@nestjs/graphql';
import { ProposalStatus, ReviewDecision } from '@prisma/client';
import { PageInfo } from '../../common/pagination/cursor.util';
import { SchemaVersionModel } from '../registry/registry.models';

@ObjectType('ProposalReview')
export class ProposalReviewModel {
  @Field(() => ID)
  id: string;

  @Field(() => ID)
  proposalId: string;

  @Field(() => ID, { nullable: true })
  reviewerId: string | null;

  @Field(() => ReviewDecision)
  decision: ReviewDecision;

  @Field(() => String, { nullable: true })
  body: string | null;

  @Field()
  createdAt: Date;
}

@ObjectType('SchemaProposal')
export class SchemaProposalModel {
  @Field(() => ID)
  id: string;

  @Field(() => ID)
  projectId: string;

  @Field(() => Int)
  proposalNumber: number;

  @Field()
  title: string;

  @Field(() => String, { nullable: true })
  description: string | null;

  @Field(() => ProposalStatus)
  status: ProposalStatus;

  @Field(() => ID, { nullable: true })
  baseVersionId: string | null;

  @Field(() => ID, { nullable: true })
  mergedVersionId: string | null;

  @Field()
  candidateSdl: string;

  @Field()
  candidateSdlHash: string;

  @Field(() => Int)
  breakingCount: number;

  @Field(() => Int)
  dangerousCount: number;

  @Field(() => Int)
  safeCount: number;

  @Field(() => ID, { nullable: true })
  authorId: string | null;

  @Field(() => Date, { nullable: true })
  mergedAt: Date | null;

  @Field(() => Date, { nullable: true })
  closedAt: Date | null;

  @Field()
  createdAt: Date;

  @Field()
  updatedAt: Date;
}

@ObjectType()
export class SchemaProposalEdge {
  @Field()
  cursor: string;

  @Field(() => SchemaProposalModel)
  node: SchemaProposalModel;
}

@ObjectType()
export class SchemaProposalConnection {
  @Field(() => [SchemaProposalEdge])
  edges: SchemaProposalEdge[];

  @Field(() => PageInfo)
  pageInfo: PageInfo;
}

@ObjectType()
export class ReviewProposalPayload {
  @Field(() => SchemaProposalModel)
  proposal: SchemaProposalModel;

  @Field(() => ProposalReviewModel)
  review: ProposalReviewModel;
}

@ObjectType()
export class MergeProposalPayload {
  @Field(() => SchemaProposalModel)
  proposal: SchemaProposalModel;

  @Field(() => SchemaVersionModel)
  version: SchemaVersionModel;
}

@InputType()
export class CreateProposalInput {
  @Field()
  title: string;

  @Field(() => String, { nullable: true })
  description?: string | null;

  @Field()
  candidateSdl: string;
}

@InputType()
export class ReviewProposalInput {
  @Field(() => ReviewDecision)
  decision: ReviewDecision;

  @Field(() => String, { nullable: true })
  body?: string | null;
}

@InputType()
export class RebaseProposalInput {
  @Field(() => String, { nullable: true })
  candidateSdl?: string | null;
}

@InputType()
export class MergeProposalInput {
  @Field(() => String, { nullable: true })
  comment?: string | null;

  @Field(() => String, { nullable: true })
  commitMessage?: string | null;

  @Field(() => String, { nullable: true })
  gitSha?: string | null;
}