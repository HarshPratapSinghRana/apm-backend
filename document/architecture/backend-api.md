# ⚙️ Subsystem Architecture: Backend API & Microservices

> **Module**: `engineering-commons-backend`  
> **Framework**: ASP.NET Core Web API (.NET 10.0)  
> **Hosting**: Azure Container Apps (`apm-backend.victoriouscoast-096f6287.eastasia.azurecontainerapps.io`)  
> **Parent System**: Engineering Commons Platform

---

## 1. Executive Summary & Purpose

The **Engineering Commons Backend** is an enterprise-grade REST API gateway and microservice engine built on ASP.NET Core (.NET 10). It centralizes business logic, governance, peer review workflows, automated certification, telemetry ingestion, and communication between developer workspaces and cloud persistence tiers.

### Key Architectural Invariants
1. **Stateless Compute**: Containerized in Azure Container Apps with zero local session dependencies; capable of scaling from 0 to N replicas on demand.
2. **CQRS Persistence Architecture**:
   - **Reads**: Cached in-memory and served with sub-5ms latency.
   - **Writes & State**: Authoritative artifacts persisted to Azure DevOps Git; relational records (reviews, bounties, certifications, usage events) persisted to SQLite/EF Core.
3. **Background Governance**: Hosts background daemon workers (e.g., `SlaMonitoringBackgroundService`) that monitor review deadlines and send automated reminders via Microsoft Graph.

---

## 2. Layered Architecture & Request Pipeline

```mermaid
flowchart TD
    REQ["HTTP Request (from VS Code / CLI / Web)"]
    
    subgraph Pipeline["ASP.NET Core Middleware Pipeline"]
        CORS["CorsMiddleware (AllowedOrigins)"]
        ERR["GlobalExceptionHandlerMiddleware"]
        AUTH["Authentication & RBAC Middleware"]
        RATE["Rate Limiting & Telemetry Headers"]
    end

    subgraph Controllers["Controller Tier (Controllers/)"]
        ART_C["ArtifactsController.cs"]
        AUTH_C["AuthController.cs"]
        REV_C["ReviewsController.cs"]
        BTY_C["BountiesController.cs"]
        CERT_C["CertificationsController.cs"]
        USAGE_C["UsageController.cs"]
        NOTIF_C["NotificationsController.cs"]
        ACCESS_C["AccessRequestsController.cs"]
    end

    subgraph Services["Domain Service Tier (Services/)"]
        MKT_S["GitHubMarketplaceService.cs / LocalMarketplaceService"]
        REV_S["ReviewService.cs & ReviewThreadService.cs"]
        BTY_S["BountyService.cs"]
        CERT_S["CertificationService.cs"]
        USAGE_S["SqliteUsageService.cs"]
        EMAIL_S["MicrosoftGraphEmailClient.cs"]
    end

    subgraph Data["Persistence Tier (Data/)"]
        EF["ApmDbContext / EF Core"]
        SQLITE["engineering-commons.db (SQLite)"]
        ADO["Azure DevOps Git Repositories"]
    end

    REQ --> Pipeline
    Pipeline --> Controllers
    Controllers --> Services
    Services --> Data
    EF --> SQLITE
    MKT_S --> ADO
```

---

## 3. Controller Breakdown & Responsibilities

| Controller | Route Base | Responsibilities |
| :--- | :--- | :--- |
| **`ArtifactsController`** | `/api/artifacts` | Artifact discovery, metadata search, version resolution, full zip download, category listing. |
| **`AuthController`** | `/api/auth` | Session authentication, Entra ID JWT claim validation, RBAC role query (`Admin`, `Reviewer`, `Producer`, `Consumer`). |
| **`ReviewsController`** | `/api/reviews` | Artifact submission, multi-file PR diff generation, line-level comments, approval/rejection voting. |
| **`BountiesController`** | `/api/bounties` | Community bounty creation, claiming, verification, and completion transitions. |
| **`CertificationsController`** | `/api/certifications`| Dynamic Health Score (DHS) calculation, 5-Pillar evaluation, badge issuance. |
| **`UsageController`** | `/api/usage` | Ingestion of `INSTALL` and `INVOKE` events, aggregation of platform telemetry. |
| **`NotificationsController`**| `/api/notifications`| In-app notification polling, mention alerts, review assignment alerts. |
| **`AccessRequestsController`**| `/api/access-requests`| Access approval workflow for private or restricted artifacts. |

---

## 4. Domain Services Deep-Dive

### 4.1 Certification Engine (`CertificationService.cs`)
Computes the 5-Pillar Dynamic Health Score (DHS) for every artifact:
- Combines review history, approval consensus ratio, real usage telemetry, operational reliability, and security flags.
- Produces a deterministic score from `0.0` to `100.0`.
- Issues **Certified Level 1 (Community)**, **Level 2 (Verified)**, or **Level 3 (Enterprise Certified)** badges.

### 4.2 Review & Diff Engine (`ReviewService.cs`, `ReviewThreadService.cs`)
- Interacts with Azure DevOps Git to fetch commit histories and file trees.
- Produces unified diff representations for multi-file submissions.
- Manages threaded conversations tied to specific file paths and line numbers.

### 4.3 Background SLA Worker (`SlaMonitoringBackgroundService.cs`)
- An `IHostedService` executing continuously on a scheduled interval (every 60 minutes).
- Scans all open reviews for approaching or breached SLAs (e.g., 48-hour review turnaround).
- Automatically emits escalation notifications to reviewers and platform admins via Microsoft Graph.

---

## 5. Database Schema & Persistence

The backend utilizes **Entity Framework Core (EF Core)** with SQLite (`engineering-commons.db`):

```mermaid
erDiagram
    ARTIFACTS ||--o{ REVIEWS : "undergoes"
    ARTIFACTS ||--o{ CERTIFICATIONS : "evaluated_in"
    ARTIFACTS ||--o{ USAGE_EVENTS : "tracked_by"
    REVIEWS ||--o{ REVIEW_THREADS : "contains"
    REVIEW_THREADS ||--o{ REVIEW_COMMENTS : "holds"
    REVIEWS ||--o| BOUNTIES : "fulfills"
    USERS ||--o{ NOTIFICATIONS : "receives"

    ARTIFACTS {
        string Id PK
        string Name
        string Type
        string Version
        string Category
        string Author
        string Description
        datetime CreatedAt
    }

    REVIEWS {
        string Id PK
        string ArtifactId FK
        string SubmitterEmail
        string Status
        string TargetBranch
        datetime SubmittedAt
        datetime DueDate
    }

    REVIEW_THREADS {
        string Id PK
        string ReviewId FK
        string FilePath
        int LineNumber
        string Status
    }

    REVIEW_COMMENTS {
        string Id PK
        string ThreadId FK
        string AuthorEmail
        string Content
        datetime CreatedAt
    }

    CERTIFICATIONS {
        string Id PK
        string ArtifactId FK
        double Score
        string BadgeLevel
        datetime EvaluatedAt
    }

    USAGE_EVENTS {
        string Id PK
        string ArtifactName FK
        string Action
        string Source
        string UserEmail
        datetime Timestamp
    }
```

### Applying Migrations
Database schema updates are managed through EF Core migrations and helper scripts:
```powershell
# Run pending migrations against cip.db / engineering-commons.db
./scripts/Run-DatabaseMigrations.ps1

# Rollback last migration if needed
./scripts/Rollback-DatabaseMigrations.ps1
```

---

## 6. Docker Containerization & Deployment

The backend is packaged into a minimal, hardened container image via multi-stage build:

### Dockerfile Breakdown
```dockerfile
# Stage 1: Build & Publish
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY ["engineering-commons-backend.csproj", "./"]
RUN dotnet restore "engineering-commons-backend.csproj"
COPY . .
RUN dotnet publish "engineering-commons-backend.csproj" -c Release -o /app/publish /p:UseAppHost=false

# Stage 2: Final Runtime Image
FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS final
WORKDIR /app
COPY --from=build /app/publish .
ENV PORT=5000
EXPOSE 5000
ENTRYPOINT ["dotnet", "engineering-commons-backend.dll"]
```

---

## 7. Running & Testing Locally

```powershell
cd engineering-commons-backend

# 1. Restore & Build
dotnet restore
dotnet build

# 2. Run backend locally on http://localhost:5000
dotnet run

# 3. In another terminal, run backend tests (xUnit)
cd ../engineering-commons-backend.Tests
dotnet test
```

