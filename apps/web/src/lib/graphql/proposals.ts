import type { ChangeCriticality, SchemaChangeCode } from '@schemahub/schema-engine';

export type ProposalStatus = 'OPEN' | 'APPROVED' | 'MERGED' | 'REJECTED' | 'CLOSED';
export type ReviewDecision = 'COMMENTED' | 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED';

export interface ProposalListItem {
  id: string;
  proposalNumber: number;
  title: string;
  status: ProposalStatus;
  baseVersionId: string | null;
  breakingCount: number;
  dangerousCount: number;
  safeCount: number;
  isStale: boolean;
  createdAt: string;
  updatedAt: string;
  author: { id: string; name: string } | null;
  baseVersion: { id: string; versionNumber: number } | null;
}

export interface ProposalDetail extends ProposalListItem {
  description: string | null;
  candidateSdl: string;
  candidateSdlHash: string;
  mergedAt: string | null;
  author: { id: string; name: string; email: string } | null;
  baseVersion: {
    id: string;
    versionNumber: number;
    sdl: string;
    sdlHash: string;
  } | null;
  mergedVersion: { id: string; versionNumber: number } | null;
  changes: Array<{
    id: string;
    criticality: ChangeCriticality;
    code: SchemaChangeCode;
    path: string;
    message: string;
  }>;
  reviews: Array<{
    id: string;
    decision: ReviewDecision;
    body: string | null;
    createdAt: string;
    reviewer: { id: string; name: string } | null;
  }>;
}

export interface SchemaVersionListItem {
  id: string;
  versionNumber: number;
  sdlHash: string;
  commitMessage: string | null;
  gitSha: string | null;
  breakingCount: number;
  dangerousCount: number;
  safeCount: number;
  createdAt: string;
  publishedByUser: { id: string; name: string } | null;
  publishedByApiKeyName: string | null;
}

export interface SchemaDiffData {
  diffSchemaVersions: {
    fromVersionNumber: number | null;
    toVersionNumber: number;
    fromSdl: string | null;
    toSdl: string;
    summary: { breaking: number; dangerous: number; safe: number };
    changes: Array<{
      criticality: ChangeCriticality;
      code: SchemaChangeCode;
      path: string;
      message: string;
    }>;
  };
}

export const PROPOSALS_LIST_QUERY = /* GraphQL */ `
  query ProposalsList($projectId: ID!, $status: ProposalStatus, $first: Int) {
    proposals(projectId: $projectId, status: $status, first: $first) {
      edges {
        cursor
        node {
          id
          proposalNumber
          title
          status
          baseVersionId
          breakingCount
          dangerousCount
          safeCount
          isStale
          createdAt
          updatedAt
          author {
            id
            name
          }
          baseVersion {
            id
            versionNumber
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

export const PROPOSAL_DETAIL_QUERY = /* GraphQL */ `
  query ProposalDetail($proposalId: ID!) {
    proposalById(proposalId: $proposalId) {
      id
      proposalNumber
      title
      description
      status
      baseVersionId
      candidateSdl
      candidateSdlHash
      breakingCount
      dangerousCount
      safeCount
      isStale
      mergedAt
      createdAt
      updatedAt
      author {
        id
        name
        email
      }
      baseVersion {
        id
        versionNumber
        sdl
        sdlHash
      }
      mergedVersion {
        id
        versionNumber
      }
      changes {
        id
        criticality
        code
        path
        message
      }
      reviews {
        id
        decision
        body
        createdAt
        reviewer {
          id
          name
        }
      }
    }
  }
`;

export const REVIEW_PROPOSAL_MUTATION = /* GraphQL */ `
  mutation ReviewProposal($proposalId: ID!, $input: ReviewProposalInput!) {
    reviewProposal(proposalId: $proposalId, input: $input) {
      proposal {
        id
        status
      }
      review {
        id
        decision
        body
        createdAt
      }
    }
  }
`;

export const REBASE_PROPOSAL_MUTATION = /* GraphQL */ `
  mutation RebaseProposal($proposalId: ID!, $input: RebaseProposalInput) {
    rebaseProposal(proposalId: $proposalId, input: $input) {
      id
      status
      baseVersionId
      isStale
      breakingCount
      dangerousCount
      safeCount
    }
  }
`;

export const MERGE_PROPOSAL_MUTATION = /* GraphQL */ `
  mutation MergeProposal($proposalId: ID!, $input: MergeProposalInput) {
    mergeProposal(proposalId: $proposalId, input: $input) {
      proposal {
        id
        status
      }
      version {
        id
        versionNumber
        sdlHash
      }
    }
  }
`;

export const CLOSE_PROPOSAL_MUTATION = /* GraphQL */ `
  mutation CloseProposal($proposalId: ID!) {
    closeProposal(proposalId: $proposalId) {
      id
      status
    }
  }
`;

export const PROPOSAL_UPDATED_SUBSCRIPTION = /* GraphQL */ `
  subscription ProposalUpdated($projectId: ID!) {
    proposalUpdated(projectId: $projectId) {
      id
      proposalNumber
      status
      updatedAt
    }
  }
`;

export const SCHEMA_VERSIONS_LIST_QUERY = /* GraphQL */ `
  query SchemaVersionsList($projectId: ID!, $first: Int, $after: String) {
    schemaVersions(projectId: $projectId, first: $first, after: $after) {
      edges {
        cursor
        node {
          id
          versionNumber
          sdlHash
          commitMessage
          gitSha
          breakingCount
          dangerousCount
          safeCount
          createdAt
          publishedByUser {
            id
            name
          }
          publishedByApiKeyName
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

export const DIFF_SCHEMA_VERSIONS_QUERY = /* GraphQL */ `
  query DiffSchemaVersions(
    $projectId: ID!
    $fromVersionNumber: Int
    $toVersionNumber: Int!
  ) {
    diffSchemaVersions(
      projectId: $projectId
      fromVersionNumber: $fromVersionNumber
      toVersionNumber: $toVersionNumber
    ) {
      fromVersionNumber
      toVersionNumber
      fromSdl
      toSdl
      summary {
        breaking
        dangerous
        safe
      }
      changes {
        criticality
        code
        path
        message
      }
    }
  }
`;

export const SCHEMA_VERSION_BY_NUMBER_QUERY = /* GraphQL */ `
  query SchemaVersionByNumber($projectId: ID!, $versionNumber: Int!) {
    schemaVersion(projectId: $projectId, versionNumber: $versionNumber) {
      id
      versionNumber
      sdl
      sdlHash
      commitMessage
      createdAt
    }
  }
`;