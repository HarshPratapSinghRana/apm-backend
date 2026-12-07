# 🗺️ Architecture: API Data Flow & Endpoint Map

> **Specification**: Exhaustive REST API Route Mapping, Call Routing, and End-to-End Sequence Flows  
> **Backend Host**: `https://apm-backend.victoriouscoast-096f6287.eastasia.azurecontainerapps.io`  
> **Parent System**: Engineering Commons Platform

---

## 1. Executive Summary & Routing Philosophy

This document provides a comprehensive, route-by-route mapping of every API call in Engineering Commons, detailing:
- **Which component makes the call** (VS Code Extension, .NET CLI, or Web).
- **Where the call is routed** (Azure Container Apps Backend, Azure DevOps REST API, or Microsoft Entra ID).
- **Authentication requirements & headers**.
- **Request/Response schemas**.
- **Resilience and fallback behavior** if the network or endpoint is unreachable.

---

## 2. Global API Endpoint Reference

### 2.1 Authentication & Identity (`/api/auth`)

| Method | Endpoint | Caller | Destination | Auth Header | Description | Fallback if Offline |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/login` | Extension / CLI | Backend | None | Submits email & password credentials to generate an enterprise JWT session token. | Checks local `~/.engineering-commons/session.json`. |
| `POST` | `/api/auth/sso` | Extension / CLI | Backend | Bearer Entra JWT | Exchanges Microsoft Entra ID access token for authenticated session & roles. | Reads token claims directly on client via `SessionFileAuthStatusProvider`. |
| `GET` | `/api/auth/me` | Extension / CLI | Backend | `Authorization: Bearer <token>` | Returns current user profile, email, and granted RBAC roles. | Reads cached profile from `governance/user-roles.json`. |
| `GET` | `/api/auth/roles` | Extension / CLI | Backend | `Authorization: Bearer <token>` | Returns list of assigned roles (`Admin`, `Reviewer`, `Producer`, `Consumer`). | Resolves role from local session file claims. |

---

### 2.2 Artifact Discovery & Downloads (`/api/artifacts`)

| Method | Endpoint | Caller | Destination | Auth Header | Description | Fallback if Offline |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/artifacts` | Extension / CLI | Backend | Optional Bearer | Searches and lists all certified AI artifacts with optional category and search query filters. | Serves from 15-min in-memory cache, then `resources/catalog/masterCatalog.json`. |
| `GET` | `/api/artifacts/{name}` | Extension / CLI | Backend | Optional Bearer | Resolves full metadata, description, author, versions, and file structure for a single artifact. | Resolves entry from `masterCatalog.json`. |
| `GET` | `/api/artifacts/{name}/versions` | Extension / CLI | Backend | Optional Bearer | Lists all published semver versions for an artifact. | Reads `versions` array from local catalog. |
| `GET` | `/api/artifacts/{name}/download` | Extension / CLI | Backend | `Authorization: Bearer <token>` | Downloads complete package payload containing array of `{ path, content }` files. | **Primary Fallback**: ADO Git Items API.<br/>**Secondary**: `artifacts-json/{name}.json`.<br/>**Tertiary**: Bundled `masterCatalog.json`. |
| `POST` | `/api/artifacts/sync` | Admin / CLI | Backend | `Authorization: Bearer <token>` (Admin) | Triggers background synchronization between ADO Git and in-memory catalog cache. | N/A (Admin manual trigger). |

---

### 2.3 Peer Reviews & Submissions (`/api/reviews`)

| Method | Endpoint | Caller | Destination | Auth Header | Description | Fallback if Offline |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/reviews` | Extension / CLI | Backend | `Authorization: Bearer <token>` | Lists active and historical artifact submissions awaiting peer review. | Queries `governance/submissions.json`. |
| `POST` | `/api/reviews` | Extension / CLI | Backend | `Authorization: Bearer <token>` | Submits a new artifact for peer review (triggers ADO PR creation). | Buffers submission locally in workspace. |
| `GET` | `/api/reviews/{id}` | Extension / CLI | Backend | `Authorization: Bearer <token>` | Fetches detailed review status, assigned reviewers, and due dates. | Reads from local SQLite review cache. |
| `GET` | `/api/reviews/{id}/diff` | Extension | Backend / ADO | `Authorization: Bearer <token>` | Retrieves file-by-file Git commit diffs for rendering in side-by-side PR diff viewer. | Direct call to ADO Git Iterations API via `adoGovernanceService.ts`. |
| `POST` | `/api/reviews/{id}/threads`| Extension | Backend | `Authorization: Bearer <token>` | Creates a new discussion thread or line-level comment on a specific file diff. | Writes to `governance/review-threads.json`. |
| `POST` | `/api/reviews/{id}/vote` | Extension / CLI | Backend | `Authorization: Bearer <token>` (Reviewer)| Casts review vote (`Approved`, `ChangesRequested`, `Rejected`) with review justification. | Records vote in local manifest and ADO PR thread. |

---

### 2.4 Community Bounties (`/api/bounties`)

| Method | Endpoint | Caller | Destination | Auth Header | Description | Fallback if Offline |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/bounties` | Extension / CLI | Backend | Optional Bearer | Lists all open, claimed, and completed community development bounties. | Reads local `governance/bounties.json`. |
| `POST` | `/api/bounties/{id}/claim` | Extension / CLI | Backend | `Authorization: Bearer <token>` | Claims an open bounty for the authenticated developer, starting SLA timer. | Direct call to ADO Work Items API. |
| `POST` | `/api/bounties/{id}/complete`| Extension / CLI| Backend | `Authorization: Bearer <token>` | Marks bounty completed and attaches reference PR ID for administrative payout. | Direct call to ADO Work Items API. |

---

### 2.5 5-Pillar Certifications (`/api/certifications`)

| Method | Endpoint | Caller | Destination | Auth Header | Description | Fallback if Offline |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/certifications/{name}` | Extension / CLI | Backend | Optional Bearer | Returns the 5-Pillar Dynamic Health Score (DHS) breakdown and badge tier. | Computes DHS client-side via `certificationService.ts`. |
| `POST` | `/api/certifications/evaluate`| CLI / Backend | Backend | `Authorization: Bearer <token>` (Admin)| Forces re-evaluation of all 5 pillars for specified artifact. | Executes local calculation against `governance/certifications.json`. |

---

### 2.6 Usage Telemetry & Ingestion (`/api/usage`)

| Method | Endpoint | Caller | Destination | Auth Header | Description | Fallback if Offline |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/usage/events` | Extension / CLI | Backend | Optional Bearer | Ingests scrubbed `INSTALL` and `INVOKE` usage telemetry events. | Appends scrubbed payload to local `governance/usage-events.json`. |
| `GET` | `/api/usage/summary` | Extension | Backend | `Authorization: Bearer <token>` | Fetches aggregated platform adoption metrics for Usage Analytics dashboard. | Aggregates local `usage-events.json` records. |

---

## 3. End-to-End Sequence Flows

### 3.1 Artifact Installation & 4-Tier Fallback Sequence

```mermaid
sequenceDiagram
    autonumber
    actor Dev as Developer
    participant VSC as VS Code Extension (installCommand.ts)
    participant ADO as Azure DevOps Git API
    participant ACA as Backend API (/api/artifacts)
    participant Local as Local Catalogs & Synthesizer
    participant Disk as Workspace Disk

    Dev->>VSC: Click "Install to Workspace" (e.g. git-auto-commit)
    
    alt Tier 1: Try Azure DevOps Git API
        VSC->>ADO: GET /items?scopePath=skills/git-auto-commit&recursionLevel=full
        ADO-->>VSC: 200 OK (Tree & Blobs)
    else Tier 1 Fails (Timeout / Offline)
        VSC->>ACA: GET /api/artifacts/git-auto-commit/download
        alt Tier 2: Backend API Succeeds
            ACA-->>VSC: 200 OK ({ type, version, files: [...] })
        else Tier 2 Fails
            VSC->>Local: Check artifacts-json/ or masterCatalog.json
            alt Tier 3 & 4: Local Master Catalog Found
                Local-->>VSC: Return files from masterCatalog.json
            else Tier 5: Synthesis Needed
                Local-->>VSC: Synthesize complete enterprise skill from README.md
            end
        end
    end

    VSC->>Disk: Place .github/agents/git-auto-commit.agent.md (if agent)
    VSC->>Disk: Place .github/skills/git-auto-commit/SKILL.md & README.md
    VSC->>Disk: Place .agents/skills/git-auto-commit/SKILL.md & README.md
    VSC->>Disk: Place skills/git-auto-commit/SKILL.md & README.md
    VSC->>Disk: Record .cip/installed/git-auto-commit.json manifest
    VSC-->>Dev: ✓ Successfully installed (Files Placed & Copilot Ready)
```

---

### 3.2 Peer Review & PR Submission Flow

```mermaid
sequenceDiagram
    autonumber
    actor Producer as Artifact Producer
    actor Reviewer as Peer Reviewer
    participant VSC as VS Code Extension
    participant Backend as Backend API Gateway
    participant ADO as Azure DevOps Git & PRs

    Producer->>VSC: Submit Artifact via Contribute Tab
    VSC->>Backend: POST /api/reviews ({ artifactName, files, metadata })
    Backend->>ADO: Create branch submissions/<producer>/<artifact>
    Backend->>ADO: Commit artifact files to branch
    Backend->>ADO: Open Pull Request targeting 'main'
    ADO-->>Backend: PR #184 Created
    Backend-->>VSC: 201 Created (Review ID: REV-184)

    Reviewer->>VSC: Open Bounties & Reviews Tab
    VSC->>Backend: GET /api/reviews/REV-184/diff
    Backend->>ADO: GET /pullRequests/184/iterations
    ADO-->>Backend: Git Diffs
    Backend-->>VSC: Return Multi-File Diff Payload
    VSC-->>Reviewer: Render Side-by-Side Diff Viewer

    Reviewer->>VSC: Add Line Comment on SKILL.md
    VSC->>Backend: POST /api/reviews/REV-184/threads
    Reviewer->>VSC: Click "Approve Submission"
    VSC->>Backend: POST /api/reviews/REV-184/vote ({ vote: "Approved" })
    Backend->>ADO: Submit PR Approval & Complete Merge to main
    Backend->>Backend: Trigger 5-Pillar Certification Recalculation
```

