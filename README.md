# 🏛️ Engineering Commons (CIP)

[![Version](https://img.shields.io/badge/version-1.2.8-blue.svg)](./package.json)
[![Build Status](https://img.shields.io/badge/build-passing-brightgreen.svg)](https://dev.azure.com/MAQInternalCIP-Engineering-Commons/Engineering%20Commons)
[![Tests](https://img.shields.io/badge/tests-166%20passing-success.svg)](./engineering-commons-vscode)
[![Suite Tests](https://img.shields.io/badge/suite%20tests-35%2F35%20passing-success.svg)](./engineering-commons-vscode)
[![Cloud Infrastructure](https://img.shields.io/badge/hosting-Azure%20Container%20Apps-0078D4.svg)](https://azure.microsoft.com/en-us/products/container-apps)
[![Identity](https://img.shields.io/badge/auth-Microsoft%20Entra%20ID%20SSO-blue.svg)](https://learn.microsoft.com/en-us/entra/identity/)
[![Certification](https://img.shields.io/badge/governance-5--Pillar%20Certified-gold.svg)](./docs/architecture/certification-layer.md)

> **Enterprise AI Artifact Registry, Private Marketplace & Autonomous Governance Platform**  
> *Seamlessly discover, certify, install, review, and track high-value AI Agents, Skills, MCP Servers, and Prompt Playbooks for GitHub Copilot, Antigravity, and Enterprise IDEs.*

---

## 📖 Master Documentation & Handover Map

If you are a new engineer or team member onboarding onto this project, start with the **[Master Onboarding & Architecture Handover Guide](./docs/MASTER_ONBOARDING_GUIDE.md)**.

### Complete Documentation Suite

```
CIP-Engineering Commons/
├── README.md                                          <-- You are here (Repository Overview)
└── docs/
    ├── MASTER_ONBOARDING_GUIDE.md                     <-- Orientation, Reading Order & Dev Workflow
    ├── architecture/
    │   ├── vscode-extension.md                        <-- VS Code Extension Architecture & Webviews
    │   ├── cli.md                                     <-- .NET 10 Cross-Platform CLI Tool
    │   ├── backend-api.md                             <-- ASP.NET Core Web API & SQLite / EF Core DB
    │   ├── ado-governance.md                          <-- Azure DevOps Git, REST API & Security
    │   ├── certification-layer.md                     <-- 5-Pillar DHS Algorithm & Quality Scoring
    │   ├── bounty-service.md                          <-- Peer Review Engine, Diff Viewer & SLAs
    │   └── api-data-flow-map.md                       <-- Route-by-Route API Mapping & Sequence Flows
    └── infrastructure/
        └── azure-resource-groups.md                   <-- Azure Resources, Container Apps & Cloud Setup
```

---

## 🎯 Executive Overview & Value Proposition

**Engineering Commons** solves the enterprise challenge of fragmented, unvetted AI prompts and custom scripts by providing a **unified, verified private marketplace** directly inside Visual Studio Code and developer command lines:

1. **Enterprise Discovery**: Search, filter, and inspect over 236+ verified AI artifacts across domains (Cloud Architecture, C#, Python, SQL, C++, Go, Terraform, Testing, Security).
2. **Dual-Model Native AI Invocation**:
   - **GitHub Copilot Agents**: Installed into `.github/agents/<name>.agent.md` for conversational execution via `@<agent-name>`.
   - **GitHub Copilot Skills**: Installed into `.github/skills/<name>/SKILL.md` for slash commands (`/<skill-name>`).
   - **Google Antigravity / AGY Skills**: Installed into `.agents/skills/<name>/SKILL.md` for autonomous agent execution.
3. **Deterministic 5-Pillar Certification**: Artifacts earn certification badges (Levels 1, 2, and 3) based on real-world adoption, crash-free reliability, verified approvals, and secret-leak security scanning.
4. **Peer Review Diff Viewer & Community Bounties**: Propose new artifacts or version updates with side-by-side Git diffing, line-level code comments, SLA monitoring, and claimed bounties.
5. **Multi-Tier Fallback Installation**: Guarantees 100% installation availability across Azure DevOps Git, Azure Container Apps Backend API, local workspace bundles, and offline master catalogs.
6. **Zero-Secret Client Architecture**: Developers authenticate via Microsoft Entra ID (Azure AD) SSO. No sensitive personal access tokens (PATs) or backend secrets are ever stored in client code.

---

## 🏗️ System Architecture

```mermaid
flowchart TD
    subgraph CLIENT_TIER["1. Client Layer (Developer Workspace)"]
        direction TB
        DEV["👤 Enterprise Developer"]
        VSC["🧩 VS Code Extension (v1.2.8)<br/>Marketplace • Details • Diff Viewer • Usage Dashboard"]
        CLI["⌨️ .NET 10 CLI (EngineeringCommonsCli)<br/>install • list • review • bounty • status"]
        DEV --> VSC
        DEV --> CLI
    end

    subgraph IDENTITY_TIER["2. Identity & Access Layer"]
        direction TB
        ENTRA["🔐 Microsoft Entra ID (Azure AD)<br/>Tenant: e4d98dd2-9199-42e5-ba8b-da3e763ede2e<br/>Client: a5f3ba81-4c95-4c74-afd9-38b72cf39156"]
        RBAC["🛡️ RBAC Policy Engine<br/>Consumer • Producer • Reviewer • Admin"]
        ENTRA --> RBAC
    end

    subgraph CLOUD_TIER["3. Azure Container Apps Backend Gateway"]
        direction TB
        ACA["📦 Azure Container App (.NET 10 Web API)<br/>apm-backend.victoriouscoast-096f6287.eastasia.azurecontainerapps.io"]
        subgraph SERVICES["Micro-Services"]
            direction LR
            ART_SRV["Artifacts Service"]
            CERT_SRV["5-Pillar Certification"]
            REV_SRV["Review & Diff Engine"]
            USAGE_SRV["OpenTelemetry Logging"]
            SLA_SRV["SLA Background Worker"]
        end
        ACA --> SERVICES
    end

    subgraph PERSISTENCE_TIER["4. Authoritative Persistence & Git Tier"]
        direction TB
        ADO["🐙 Azure DevOps Git<br/>Org: MAQInternalCIP-Engineering-Commons<br/>Repo: Engineering Commons (main)"]
        SQL["🗄️ SQLite / EF Core<br/>engineering-commons.db"]
        CATALOG["📚 Bundled Master Catalog<br/>masterCatalog.json (236+ Artifacts)"]
    end

    VSC -->|SSO JWT| ENTRA
    CLI -->|SSO JWT| ENTRA
    VSC -->|HTTPS :443| ACA
    CLI -->|HTTPS :443| ACA
    VSC -.->|Direct ADO Fallback| ADO
    VSC -.->|Offline Catalog Fallback| CATALOG
    SERVICES --> ADO
    SERVICES --> SQL
```

---

## 📂 Repository Layout

```
CIP-Engineering Commons/
├── .agents/skills/                   # Local Antigravity IDE Skills
├── .github/
│   ├── agents/                       # GitHub Copilot Agents (.agent.md)
│   ├── skills/                       # GitHub Copilot Skills (SKILL.md)
│   └── prompts/                      # Copilot Prompt Playbooks (.prompt.md)
├── api/
│   └── artifacts-catalog.json        # Static REST API catalog cache
├── docs/                             # Authoritative System & Architecture Docs
│   ├── MASTER_ONBOARDING_GUIDE.md    # Handover and reading guide
│   ├── architecture/                 # Detailed subsystem documents
│   └── infrastructure/               # Cloud, Container Apps, and Resource Groups
├── engineering-commons-backend/      # ASP.NET Core Web API (.NET 10)
│   ├── Controllers/                  # REST Controllers (Artifacts, Reviews, etc.)
│   ├── Data/                         # EF Core DbContext & Migrations
│   ├── Services/                     # Business Logic (Bounties, Certifications)
│   └── Dockerfile                    # Container configuration for Azure Container Apps
├── engineering-commons-backend.Tests/# Backend Unit & Integration Tests (xUnit)
├── engineering-commons-vscode/       # Official Visual Studio Code Extension
│   ├── src/
│   │   ├── commands/                 # User Commands (install, login, contribute, etc.)
│   │   ├── services/                 # Clients (adoGovernance, usage, certification)
│   │   └── views/                    # Webview Providers (sidebar, details, diffs)
│   ├── resources/catalog/            # Bundled masterCatalog.json
│   └── package.json                  # Extension Manifest & Commands
├── EngineeringCommonsCli/            # Cross-Platform .NET 10 CLI
│   ├── Commands/                     # CLI Commands (install, list, bounty, review)
│   └── Services/                     # Client services and SQLite storage
├── EngineeringCommonsCli.Tests/      # CLI Unit Tests
├── governance/                       # Governance JSON schemas & manifests
├── scripts/                          # Database migration and utility scripts
├── skills/                           # Canonical workspace skills
└── cip.yml                           # Workspace CIP metadata configuration
```

---

## 🚀 Quick Start Guide

### 1. Visual Studio Code Extension

#### Running in Development / Debug Mode (`F5`)
1. Open this repository root in Visual Studio Code.
2. Install dependencies:
   ```bash
   cd engineering-commons-vscode
   npm install
   npm run compile
   ```
3. Press `F5` (or click **Run & Debug** > **Run Extension (Debug Mode)**).
4. An **Extension Development Host** will open with the Engineering Commons activity bar icon available in the left sidebar.

#### Running Extension Tests
```bash
cd engineering-commons-vscode

# Run dedicated feature test suites (35 tests)
npm run test:suites

# Run full test suite (166 tests across all modules)
npm test
```

#### Packaging and Installing the VSIX
```bash
cd engineering-commons-vscode

# Build production VSIX package
npm run package

# Install directly into your active VS Code instance
& "$env:LOCALAPPDATA\Programs\Microsoft VS Code\bin\code.cmd" --install-extension "engineering-commons-vscode-1.2.8.vsix" --force
```

---

### 2. Backend Web API (.NET 10)

#### Building and Running Locally
```powershell
cd engineering-commons-backend

# Restore and build
dotnet restore
dotnet build

# Apply SQLite database migrations
../scripts/Run-DatabaseMigrations.ps1

# Start the API server locally on port 5000
dotnet run
```
API endpoints will be active at `http://localhost:5000/api/artifacts`.

#### Running Backend Tests
```powershell
cd engineering-commons-backend.Tests
dotnet test
```

---

### 3. Command Line Interface (CLI)

#### Running Commands via CLI
```powershell
cd EngineeringCommonsCli

# List all available AI artifacts
dotnet run -- list

# Install an artifact directly into workspace
dotnet run -- install git-auto-commit

# Check authentication and platform status
dotnet run -- status
```

#### Publishing Standalone Binary
```powershell
dotnet publish -c Release -r win-x64 --self-contained -p:PublishSingleFile=true -o ./publish
```

---

## 👥 Usage Guide by Role

### 🛍️ Consumer (Developer using AI Artifacts)
1. **Browse Marketplace**: Open the Engineering Commons panel in VS Code to see featured artifacts, certification badges, and categories.
2. **Inspect Details**: Click any artifact card to open the rich Details tab, viewing full documentation, certified versions, and exact file structures.
3. **Install**:
   - Click **Install to Workspace** for immediate placement into `.github/agents/`, `.github/skills/`, and `.agents/skills/`.
   - Click **Download ZIP** to package a standalone archive for air-gapped personal VMs.
4. **Invoke in Copilot**:
   - For agents: Open GitHub Copilot Chat and type `@<agent-name> <your directive>`.
   - For skills: Type `/<skill-name>` or ask Copilot to execute the workflow.

### ✍️ Producer (Contributing AI Artifacts)
1. **Develop Artifact**: Create your Agent, Skill, or Prompt following the standard manifest structure in `cip.yml`.
2. **Submit via Webview**: Open the **Contribute** tab in VS Code, input artifact details, category, tags, and source files.
3. **Automated Submission**: The extension bundles the files, signs the submission with your Entra ID identity, and creates an Azure DevOps Pull Request for peer review.

### 🔍 Reviewer & Quality Auditor
1. **Review Bounties**: Open the **Bounties & Reviews** tab to claim open review requests.
2. **Multi-File Diff Viewer**: Inspect PR diffs side-by-side inside the VS Code webview.
3. **Line-Level Feedback**: Add line comments, approve submissions, or request revisions.
4. **Automatic Certification**: Approved submissions automatically trigger the 5-Pillar certification recalculation.

### 🛡️ Administrator
1. **RBAC Management**: Manage roles (`Admin`, `Reviewer`, `Producer`, `Consumer`) through `user-roles.json` or Entra ID App Roles.
2. **Certification Thresholds**: Configure certification weights and minimum review counts in `appsettings.json`.
3. **Telemetry & Audit**: View comprehensive platform usage analytics in the **Usage Analytics** dashboard.

---

## 🏛️ Key Cloud Infrastructure & Endpoints

| Resource Component | Endpoint / Identifier | Description |
| :--- | :--- | :--- |
| **Azure Container Apps Gateway** | `https://apm-backend.victoriouscoast-096f6287.eastasia.azurecontainerapps.io` | Serverless .NET 10 API hosting all microservices. |
| **Microsoft Entra ID Tenant** | `e4d98dd2-9199-42e5-ba8b-da3e763ede2e` | Enterprise single sign-on tenant. |
| **Entra ID App Registration** | `a5f3ba81-4c95-4c74-afd9-38b72cf39156` | Client ID powering SSO for VS Code & Backend. |
| **Azure DevOps Organization** | `MAQInternalCIP-Engineering-Commons` | Authoritative Git repository & Work Item tracking. |
| **ADO Project & Repo** | `Engineering Commons` (Branch: `main`) | Source repository hosting artifact definitions. |

---

## 📚 Complete Document Reading List

For full architectural deep-dives, proceed in this order:

1. [MASTER_ONBOARDING_GUIDE.md](./docs/MASTER_ONBOARDING_GUIDE.md) — Comprehensive handover guide.
2. [docs/architecture/vscode-extension.md](./docs/architecture/vscode-extension.md) — Visual Studio Code extension architecture.
3. [docs/architecture/cli.md](./docs/architecture/cli.md) — .NET 10 Cross-Platform CLI deep-dive.
4. [docs/architecture/backend-api.md](./docs/architecture/backend-api.md) — ASP.NET Core backend services and SQLite database.
5. [docs/architecture/ado-governance.md](./docs/architecture/ado-governance.md) — Azure DevOps Git integration, PR policies, and RBAC.
6. [docs/architecture/certification-layer.md](./docs/architecture/certification-layer.md) — 5-Pillar certification algorithm & health scores.
7. [docs/architecture/bounty-service.md](./docs/architecture/bounty-service.md) — Bounties, peer reviews, side-by-side diff viewer, and SLAs.
8. [docs/architecture/api-data-flow-map.md](./docs/architecture/api-data-flow-map.md) — Exhaustive API route map and sequence diagrams.
9. [docs/infrastructure/azure-resource-groups.md](./docs/infrastructure/azure-resource-groups.md) — Azure cloud resources, resource groups, and scaling.

---

## 📄 License & Maintainers
- **Organization**: MAQ Software / Engineering Commons
- **Governance Contact**: `admin@maqsoftware.com`
- **Notifications**: `notifications@maqsoftware.com`
- **Confidentiality**: Enterprise Internal Engineering Asset
