# 🐙 Subsystem Architecture: Azure DevOps (ADO) Integration & Git Governance

> **Module**: `adoGovernanceService.ts` / Azure DevOps Services  
> **Organization**: `MAQInternalCIP-Engineering-Commons`  
> **Project**: `Engineering Commons`  
> **Primary Repository**: `Engineering Commons` (Branch: `main`)  
> **Parent System**: Engineering Commons Platform

---

## 1. Executive Summary & Purpose

**Azure DevOps (ADO)** provides the authoritative storage, version control, change governance, and work tracking foundation for Engineering Commons. Instead of maintaining costly proprietary blob storage or dedicated database clusters, Engineering Commons uses enterprise ADO Git repositories and Work Items to ensure **100% auditable, zero-cost, enterprise-governed asset storage**.

### Key Architectural Invariants
1. **Git as Authoritative Source of Truth**: All certified artifacts, code files, and manifests are committed to Git repositories under strict branch policies.
2. **Zero-Secret Client Policy**: Client extensions never store permanent ADO Personal Access Tokens (PATs). All ADO operations use user-delegated Microsoft Entra ID SSO tokens or are proxied through the authenticated backend gateway.
3. **Automated PR & Review Lifecycle**: When a producer contributes an artifact, an automated branch and Pull Request (PR) are created in ADO. Merges into `main` occur only when peer review consensus and 5-Pillar certification thresholds are satisfied.

---

## 2. Azure DevOps Topology & Repository Structure

```mermaid
flowchart TD
    subgraph ADO["Azure DevOps Organization: MAQInternalCIP-Engineering-Commons"]
        subgraph PROJ["Project: Engineering Commons"]
            
            subgraph REPO["Git Repository: Engineering Commons"]
                MAIN["main (Protected Branch)<br/>Certified Enterprise Artifacts"]
                FEATURE["submissions/<author>/<artifact>-v<version><br/>Pending Review Branches"]
            end

            subgraph BOARDS["Azure Boards / Work Items"]
                WI_BTY["Bounty Work Items (Task / Feature)"]
                WI_REV["Review Tracking Items"]
            end

            subgraph PIPELINES["Azure Pipelines (CI/CD Gates)"]
                SCAN["Static Analysis & Secret Scan (Gitleaks)"]
                BUILD["Extension & Backend Compilation"]
                TEST["Automated Mocha & xUnit Test Suites"]
            end

        end
    end

    CLIENT["VS Code Extension / CLI"] -->|REST API :443| REPO
    CLIENT -->|Work Item API| BOARDS
    FEATURE -->|PR Request| PIPELINES
    PIPELINES -->|On Pass & Approval| MAIN
```

---

## 3. Azure DevOps REST API Integration (`adoGovernanceService.ts`)

The client extension directly interacts with ADO via `adoGovernanceService.ts` when authenticated with an Entra ID bearer token.

### 3.1 Key Service Methods

| Method | ADO REST API Target | Purpose |
| :--- | :--- | :--- |
| `downloadArtifactFilesFromAdoAsync(artifact, version)` | `GET /_apis/git/repositories/{repo}/items?scopePath=...&recursionLevel=full` | Fetches the full tree and file contents for an artifact directly from ADO Git. |
| `getPullRequestDiffsAsync(pullRequestId)` | `GET /_apis/git/repositories/{repo}/pullRequests/{id}/iterations` | Retrieves file-by-file Git commit diffs for rendering in the VS Code side-by-side diff viewer. |
| `createPullRequestAsync(branch, title, description)` | `POST /_apis/git/repositories/{repo}/pullRequests` | Creates a new PR when a developer submits an artifact through the Contribute wizard. |
| `submitReviewFeedbackAsync(pullRequestId, thread)` | `POST /_apis/git/repositories/{repo}/pullRequests/{id}/threads` | Posts line-level review comments and votes (`Approved`, `WaitingOnAuthor`, `Rejected`). |
| `getBountiesAsync()` | `POST /_apis/wit/wiql` | Queries open community bounties via Work Item Query Language (WIQL). |

### 3.2 Resilience & Fail-Safe Architecture
If Azure DevOps encounters network timeouts or rate-limiting:
- The service gracefully intercepts the error (`console.warn('[AdoGovernanceService] ADO Git fetch attempt')`).
- The installation pipeline seamlessly falls back to the **Azure Container Apps Backend API**, local workspace bundles, or the local bundled `masterCatalog.json`.

---

## 4. Branch Policies & Quality Gates

To prevent unvetted code from polluting the enterprise registry, the `main` branch is governed by strict policies:

```
[Developer Workspace]
       │
       ▼ (Submits via Contribute Wizard)
[Branch: submissions/<user>/<artifact>]
       │
       ▼ (Automated PR Created)
┌────────────────────────────────────────────────────────┐
│  PR Policy Evaluation Gates:                           │
│  1. Minimum 1 Approved Peer Review (Reviewer Role)     │
│  2. Automated Gitleaks Secret & Credential Scan (0 leaks)
│  3. Automated Manifest Schema Validation (cip.yml)     │
│  4. Successful Compile & Test Pipeline Run             │
└──────────────────────────┬─────────────────────────────┘
                           │ (All Gates Passed)
                           ▼
               [Merged into main Branch]
                           │
                           ▼
          [Evaluated by 5-Pillar Certification]
                           │
                           ▼
          [Published to Master Catalog Registry]
```

---

## 5. Security & Authentication Configuration

### 5.1 Entra ID Bearer Token Authentication
Clients authenticate with Microsoft Entra ID using the OAuth 2.0 Authorization Code flow with PKCE:
- **Tenant ID**: `e4d98dd2-9199-42e5-ba8b-da3e763ede2e`
- **Client ID**: `a5f3ba81-4c95-4c74-afd9-38b72cf39156`
- **Requested Scopes**: `499b84ac-1321-427f-aa17-267ca6975798/.default` (Azure DevOps user delegation).

### 5.2 Backend Service Principal / PAT Configuration
The Azure Container Apps backend uses a dedicated system identity or environment variable token when performing automated background merges:
```env
AZURE_DEVOPS_ORG=MAQInternalCIP-Engineering-Commons
AZURE_DEVOPS_PROJECT=Engineering Commons
AZURE_DEVOPS_REPO=Engineering Commons
AZURE_DEVOPS_BRANCH=main
AZURE_DEVOPS_PAT=YOUR_AZURE_DEVOPS_PAT_HERE
```
> **Security Notice**: This token is stored strictly in Azure Container Apps Secret Store / Key Vault. It is never exposed in client code or frontend webviews.

