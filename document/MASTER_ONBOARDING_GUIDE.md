# 🧭 Engineering Commons — Master Onboarding & Architecture Handover Guide

> **Document Status**: Production / Authoritative Handover Blueprint  
> **Platform Version**: `v1.2.8`  
> **Target Audience**: Incoming Software Engineers, Full-Stack Developers, Cloud Architects, and Engineering Leads inheriting this repository.  
> **Repository Root**: `c:\Users\HarshPratapSinghRana\Downloads\CIP-Engineering Commons`

---

## 1. Executive Overview & Handover Mission

Welcome to **Engineering Commons** (formerly CIP / AI Leap). 

If you are reading this document, you are likely onboarding onto the project or inheriting engineering stewardship of this platform. This guide is written with one primary guarantee:

> **The Zero-To-Hero Guarantee**: Everything required to understand, develop, build, run, debug, test, deploy, and operate the entire Engineering Commons platform from scratch is documented here and across the accompanying specialized architecture documents. No institutional memory or tribal knowledge is required.

### What is Engineering Commons?
Engineering Commons is an enterprise-grade, federated AI artifact marketplace and governance platform. It enables enterprise software organizations to:
1. **Catalog & Discover**: Maintain a verified registry of AI Artifacts—including **Autonomous Agents** (Copilot & Antigravity), **AI Skills**, **MCP (Model Context Protocol) Servers**, **Command Prompts**, and **Enterprise Solution Packages**.
2. **Execute Multi-Engine AI Workflows**: Seamlessly install artifacts into local developer workspaces with native dual-engine support:
   - **GitHub Copilot**: Agents placed into `.github/agents/<name>.agent.md` and skills in `.github/skills/<name>/`.
   - **Google Antigravity / AGY**: Skills placed into `.agents/skills/<name>/SKILL.md`.
3. **Govern via 5-Pillar Certification**: Automatically evaluate artifacts based on static code analysis, peer reviews, real developer adoption telemetry, operational reliability, and secret leak scanning.
4. **Reward via Peer Reviews & Bounties**: Facilitate peer reviews with side-by-side Git diffing, line comments, SLAs, and community bounties.
5. **Zero-Cost Enterprise Hosting**: Operate on an optimized architecture leveraging **Azure Container Apps** (serverless consumption plan), **Microsoft Entra ID (Azure AD)** single sign-on, and authoritative **Azure DevOps (ADO) Git** repositories.

---

## 2. Master Reading Order & Curriculum

To build a complete mental model of the system without feeling overwhelmed, read the documentation suite in the following sequential order:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                       TIER 1: ORIENTATION & FOUNDATION                      │
│                                                                             │
│   1. Root README.md                   → Project Overview & Quick Start      │
│   2. MASTER_ONBOARDING_GUIDE.md (This)→ Reading Path, Tooling, & Handover   │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                    TIER 2: CORE SUBSYSTEM ARCHITECTURES                     │
│                                                                             │
│   3. docs/architecture/vscode-extension.md → Webviews, Commands, Placement │
│   4. docs/architecture/cli.md              → .NET 10 CLI Architecture       │
│   5. docs/architecture/backend-api.md      → ASP.NET Core Web API & DB      │
│   6. docs/architecture/ado-governance.md   → Azure DevOps Git & Governance  │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                 TIER 3: QUALITY, GOVERNANCE & BOUNTY ENGINE                 │
│                                                                             │
│   7. docs/architecture/certification-layer.md → 5-Pillar Dynamic Score & Badges
│   8. docs/architecture/bounty-service.md       → PR Diff Viewer & SLAs       │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                 TIER 4: OPERATIONS, APIS & CLOUD INFRASTRUCTURE             │
│                                                                             │
│   9. docs/architecture/api-data-flow-map.md   → Route-by-Route API Mapping  │
│  10. docs/infrastructure/azure-resource-groups.md → Cloud Setup & Runbooks  │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Detailed Document Directory

| Document | Primary Focus | Who Should Read It? | Est. Reading Time |
| :--- | :--- | :--- | :---: |
| [README.md](file:///c:/Users/HarshPratapSinghRana/Downloads/CIP-Engineering%20Commons/README.md) | High-level intro, repository map, features, usage instructions. | Everyone | 10 mins |
| [MASTER_ONBOARDING_GUIDE.md](file:///c:/Users/HarshPratapSinghRana/Downloads/CIP-Engineering%20Commons/docs/MASTER_ONBOARDING_GUIDE.md) | Central orientation, dev environment setup, developer workflow. | Everyone | 15 mins |
| [vscode-extension.md](file:///c:/Users/HarshPratapSinghRana/Downloads/CIP-Engineering%20Commons/docs/architecture/vscode-extension.md) | Extension activation, webviews, placement engine, Copilot hooks, testing. | Frontend & VS Code Developers | 25 mins |
| [cli.md](file:///c:/Users/HarshPratapSinghRana/Downloads/CIP-Engineering%20Commons/docs/architecture/cli.md) | CLI architecture, commands, offline caching, native compilation. | Backend & Tools Engineers | 20 mins |
| [backend-api.md](file:///c:/Users/HarshPratapSinghRana/Downloads/CIP-Engineering%20Commons/docs/architecture/backend-api.md) | ASP.NET Core controllers, EF Core SQLite persistence, domain events. | Backend & Cloud Engineers | 25 mins |
| [ado-governance.md](file:///c:/Users/HarshPratapSinghRana/Downloads/CIP-Engineering%20Commons/docs/architecture/ado-governance.md) | ADO Git repositories, Git Items API, token security, RBAC policies. | DevOps & Platform Engineers | 20 mins |
| [certification-layer.md](file:///c:/Users/HarshPratapSinghRana/Downloads/CIP-Engineering%20Commons/docs/architecture/certification-layer.md) | 5-pillar scoring algorithm, DHS calculation, security scanning. | Quality & Security Auditors | 20 mins |
| [bounty-service.md](file:///c:/Users/HarshPratapSinghRana/Downloads/CIP-Engineering%20Commons/docs/architecture/bounty-service.md) | Lifecycle of bounties, review threads, line-by-line diff engine, SLAs. | Product & Full-Stack Engineers | 20 mins |
| [api-data-flow-map.md](file:///c:/Users/HarshPratapSinghRana/Downloads/CIP-Engineering%20Commons/docs/architecture/api-data-flow-map.md) | Exhaustive API endpoint index, callers, request/response schemas, fallbacks. | All Developers & QA | 30 mins |
| [azure-resource-groups.md](file:///c:/Users/HarshPratapSinghRana/Downloads/CIP-Engineering%20Commons/docs/infrastructure/azure-resource-groups.md) | Azure Container Apps, Entra ID, Storage accounts, deployment runbooks. | DevOps & Infrastructure Leads | 25 mins |

---

## 3. High-Level Component Topology

```mermaid
flowchart TB
    subgraph Clients["Developer Workspaces"]
        VSC["VS Code Extension<br/>(engineering-commons-vscode)"]
        CLI["Cross-Platform CLI<br/>(EngineeringCommonsCli)"]
    end

    subgraph Identity["Identity & Security"]
        ENTRA["Microsoft Entra ID (Azure AD)<br/>Tenant: e4d98dd2-9199-42e5-ba8b-da3e763ede2e<br/>Client: a5f3ba81-4c95-4c74-afd9-38b72cf39156"]
    end

    subgraph Gateway["Serverless API Layer"]
        ACA["Azure Container Apps<br/>apm-backend.victoriouscoast-096f6287.eastasia.azurecontainerapps.io"]
    end

    subgraph CoreServices["Backend Services (.NET 10 Core)"]
        ART["Artifacts Controller<br/>Download, Search, Install"]
        REV["Review & Bounty Engine<br/>Diffs, SLA Background Worker"]
        CERT["5-Pillar Certification<br/>Dynamic Health Score (DHS)"]
        USAGE["Usage Tracking & Telemetry<br/>Otel & Structured Events"]
        NOTIF["Notification Service<br/>Graph API & In-App Alerts"]
    end

    subgraph Storage["Authoritative Storage Tier"]
        ADO["Azure DevOps Git Repositories<br/>Org: MAQInternalCIP-Engineering-Commons<br/>Project: Engineering Commons<br/>Repo: Engineering Commons (main)"]
        SQLITE["Relational SQLite / EF Core<br/>engineering-commons.db"]
        CATALOG["Local Bundled Master Catalog<br/>masterCatalog.json (236+ Artifacts)"]
    end

    VSC -->|Bearer JWT / SSO| ENTRA
    CLI -->|Bearer JWT / SSO| ENTRA
    VSC -->|REST HTTPS| ACA
    CLI -->|REST HTTPS| ACA
    VSC -.->|Direct ADO Fallback| ADO
    VSC -.->|Offline Catalog Fallback| CATALOG
    ACA --> CoreServices
    CoreServices --> ADO
    CoreServices --> SQLITE
```

---

## 4. Local Development Environment Setup

Follow this step-by-step checklist to set up your developer machine.

### 4.1 Prerequisites
Ensure the following tools are installed on your workstation:
1. **Node.js**: `v20.x` or `v22.x+` (verified with `node -v`)
2. **npm**: `v10.x+` (verified with `npm -v`)
3. **.NET SDK**: `net10.0` or `net9.0/net8.0` with compatibility (verified with `dotnet --version`)
4. **Visual Studio Code**: `1.90.0+`
5. **Git**: Installed and available in PATH (`git --version`)
6. **Azure CLI** *(Optional for deployment)*: `az --version`

### 4.2 Clone and Workspace Structure
```bash
# Clone the repository
git clone https://dev.azure.com/MAQInternalCIP-Engineering-Commons/Engineering%20Commons/_git/Engineering%20Commons
cd "CIP-Engineering Commons"
```

The workspace contains four primary sub-projects:
- `engineering-commons-vscode/`: The official VS Code extension (TypeScript).
- `engineering-commons-backend/`: The ASP.NET Core Web API (.NET 10).
- `EngineeringCommonsCli/`: The standalone command-line interface tool (.NET 10).
- `governance/`: Reference data stores, certifications, bounties, and catalog files.

---

## 5. Daily Developer Workflow & Commands

### 5.1 Working on the VS Code Extension
```powershell
# Navigate to the extension folder
cd engineering-commons-vscode

# Install dependencies
npm install

# Compile TypeScript
npm run compile

# Run compilation in watch mode during development
npm run watch

# Run dedicated test suites (Extension Activation, Login, Install, Webview, Telemetry)
npm run test:suites

# Run full test suite (166+ unit and feature tests)
npm test

# Package into production VSIX
npm run package

# Install VSIX directly into local VS Code
& "$env:LOCALAPPDATA\Programs\Microsoft VS Code\bin\code.cmd" --install-extension "engineering-commons-vscode-1.2.8.vsix" --force
```

#### Debugging the Extension in VS Code
1. Open the repository root in VS Code.
2. Switch to the Run & Debug view (`Ctrl+Shift+D`).
3. Select **"Run Extension (Debug Mode)"**.
4. Press `F5`. An **Extension Development Host** window will launch with the extension running with full debugging breakpoints enabled.

### 5.2 Working on the Backend API (.NET 10)
```powershell
# Navigate to the backend folder
cd engineering-commons-backend

# Restore NuGet packages
dotnet restore

# Build the backend
dotnet build

# Apply SQLite database migrations
../scripts/Run-DatabaseMigrations.ps1

# Run the backend locally (listening on http://localhost:5000)
dotnet run

# Run unit tests
cd ../engineering-commons-backend.Tests
dotnet test
```

### 5.3 Working on the .NET CLI Tool
```powershell
# Navigate to the CLI folder
cd EngineeringCommonsCli

# Restore & Build
dotnet restore
dotnet build

# Test CLI commands locally
dotnet run -- list
dotnet run -- install git-auto-commit
dotnet run -- status

# Publish single-file standalone executable
dotnet publish -c Release -r win-x64 --self-contained -p:PublishSingleFile=true -o ./publish
```

---

## 6. Artifact Anatomy & Multi-Directory Placement

When an artifact is installed through Engineering Commons, the system places files into canonical directories depending on its type:

```
<WorkspaceRoot>/
├── .github/
│   ├── agents/
│   │   └── <artifact-name>.agent.md   <-- Primary GitHub Copilot Chat Agent (@agent)
│   ├── skills/
│   │   └── <artifact-name>/
│   │       ├── SKILL.md               <-- GitHub Copilot Slash Command Skill
│   │       └── README.md              <-- Full Specification & Documentation
│   └── prompts/
│       └── <artifact-name>.prompt.md  <-- Reusable Copilot prompt playbook
├── .agents/
│   └── skills/
│       └── <artifact-name>/
│           ├── SKILL.md               <-- Google Antigravity / AGY Skill
│           └── README.md              <-- Documentation
├── skills/
│   └── <artifact-name>/
│       ├── SKILL.md                   <-- Canonical workspace skill
│       └── README.md                  <-- Reference documentation
├── .mcp/
│   └── <artifact-name>/
│       └── index.js                   <-- Model Context Protocol Server
├── cip.yml                            <-- Package manifest
└── .cip/
    └── installed/
        └── <artifact-name>.json       <-- Local installation tracker & file list
```

---

## 7. Operational Troubleshooting & Triage Guide

### Issue 1: "Artifact installed as a 12-line placeholder instead of full documentation"
- **Root Cause**: The catalog entry or ADO repository was missing an explicit `SKILL.md`, causing the installer to fall back to generic synthesis.
- **Resolution**:
  1. Ensure the catalog file (`masterCatalog.json` and `api/artifacts-catalog.json`) has both `skills/<name>/SKILL.md` and `skills/<name>/README.md`.
  2. Verify that `placeArtifactFilesIntoWorkspace` in `installCommand.ts` is using companion `README.md` embedding if `SKILL.md` is synthesized.
  3. Re-run `npm run test:suites` to verify placement.

### Issue 2: "User is not logged in / 401 Unauthorized"
- **Root Cause**: The active JWT session token expired or `~/.engineering-commons/session.json` is missing.
- **Resolution**:
  1. Click the **Login** button in the VS Code sidebar or execute command `Engineering Commons: Login`.
  2. Alternatively, run `engineering-commons login` via the CLI with enterprise Microsoft Entra ID SSO.
  3. If testing in an isolated environment, check that `SessionFileAuthStatusProvider` points to a valid session mock.

### Issue 3: "Remote Backend API or ADO Git is unreachable"
- **Fail-Safe Built into Platform**: The extension implements a **4-tier automatic fallback**:
  1. Attempt ADO Git REST API via bearer token.
  2. If ADO fails, query the Azure Container Apps Backend API (`https://apm-backend.victoriouscoast-096f6287.eastasia.azurecontainerapps.io`).
  3. If Backend fails, inspect local workspace `artifacts-json/<name>.json`.
  4. If that fails, query local bundled [masterCatalog.json](file:///c:/Users/HarshPratapSinghRana/Downloads/CIP-Engineering%20Commons/engineering-commons-vscode/resources/catalog/masterCatalog.json) which bundles 236+ pre-indexed artifacts with complete code files.

---

## 8. Key Repository Accounts & Endpoints

| Resource | Purpose | Configuration / Value |
| :--- | :--- | :--- |
| **Azure Container Apps Backend** | Primary REST API & proxy | `https://apm-backend.victoriouscoast-096f6287.eastasia.azurecontainerapps.io` |
| **Entra ID Tenant ID** | Single Sign-On Identity | `e4d98dd2-9199-42e5-ba8b-da3e763ede2e` |
| **Entra ID Client ID** | VS Code & Backend App ID | `a5f3ba81-4c95-4c74-afd9-38b72cf39156` |
| **ADO Organization** | Git repos & Work Items | `MAQInternalCIP-Engineering-Commons` |
| **ADO Project** | Core Project | `Engineering Commons` |
| **ADO Repository** | Source Git repository | `Engineering Commons` (Branch: `main`) |
| **Admin Contact** | System governance & alerts | `admin@maqsoftware.com` / `notifications@maqsoftware.com` |

---

## 9. Next Steps

Proceed to [README.md](file:///c:/Users/HarshPratapSinghRana/Downloads/CIP-Engineering%20Commons/README.md) for a general product walkthrough, or jump directly into the technical deep-dives:
- **Extension Architecture**: [docs/architecture/vscode-extension.md](file:///c:/Users/HarshPratapSinghRana/Downloads/CIP-Engineering%20Commons/docs/architecture/vscode-extension.md)
- **API Flow Map**: [docs/architecture/api-data-flow-map.md](file:///c:/Users/HarshPratapSinghRana/Downloads/CIP-Engineering%20Commons/docs/architecture/api-data-flow-map.md)
- **Azure Cloud Infrastructure**: [docs/infrastructure/azure-resource-groups.md](file:///c:/Users/HarshPratapSinghRana/Downloads/CIP-Engineering%20Commons/docs/infrastructure/azure-resource-groups.md)

