# 🧩 Subsystem Architecture: VS Code Extension

> **Module**: `engineering-commons-vscode`  
> **Version**: `1.2.8`  
> **Language**: TypeScript (`target: ES2022`, `module: CommonJS`)  
> **Parent System**: Engineering Commons Platform

---

## 1. Executive Summary & Purpose

The **Engineering Commons VS Code Extension** is the primary developer interface for discovering, inspecting, installing, executing, reviewing, and tracking enterprise AI artifacts. It integrates directly into the developer's daily editor workflow, bridging the gap between cloud governance (Azure Container Apps & Azure DevOps) and local AI execution (GitHub Copilot and Google Antigravity).

### Core Responsibilities
1. **Glassmorphic Marketplace & UI**: Render rich, responsive sidebars and detail tabs inside VS Code webviews.
2. **Multi-Engine Placement Engine**: Automatically place and configure artifacts across both GitHub Copilot (`.github/agents/` and `.github/skills/`) and Antigravity (`.agents/skills/`).
3. **Resilient 4-Tier Download Fallback**: Guarantee artifact installation even when disconnected from Azure or ADO.
4. **Side-by-Side PR Diff Viewer**: Allow developers to conduct full peer code and prompt reviews directly in VS Code.
5. **Zero-Overhead Copilot Hook Injection**: Automatically provision the `@engineering-commons-advisor` agent into `.github/copilot-instructions.md` with zero network overhead.
6. **Telemetry & Audit Logging**: Track real installation and invocation events with strict PII credential scrubbing.

---

## 2. Extension Architecture & Module Layout

```mermaid
flowchart TD
    subgraph Core["Extension Host (src/extension.ts)"]
        ACT["activate(context)"]
        CMD_REG["Command Registry"]
        VIEW_REG["Webview View Providers"]
        ACT --> CMD_REG
        ACT --> VIEW_REG
    end

    subgraph Views["Webview Layer (src/views/)"]
        SIDEBAR["engineeringCommonsSidebarWebviewProvider.ts<br/>Marketplace • Bounties • Reviews • Usage"]
        DETAILS["artifactDetailsWebviewProvider.ts<br/>Full Details • File Viewer • 5-Pillar Scorecard"]
        CONTRIBUTE["contributeWebviewProvider.ts<br/>Artifact Submission Wizard"]
        THREAD["threadWebviewProvider.ts<br/>Multi-File Side-by-Side PR Diff Viewer"]
        DASHBOARD["usageDashboardWebviewProvider.ts<br/>Platform Telemetry Analytics"]
    end

    subgraph Commands["Command Handlers (src/commands/)"]
        CMD_INSTALL["installCommand.ts<br/>install & downloadZip"]
        CMD_LOGIN["loginCommand.ts<br/>Entra SSO & CLI Login"]
        CMD_CONTRIB["contributeCommand.ts<br/>Submission Pipeline"]
        CMD_VIS["visibilityCommand.ts<br/>Public/Private RBAC"]
    end

    subgraph Services["Core Services (src/services/)"]
        ADO_SRV["adoGovernanceService.ts<br/>Azure DevOps Git & Work Items REST API"]
        AUTH_SRV["authenticationStatusProvider.ts<br/>SessionFileAuthStatusProvider & JWT Parser"]
        HOOK_SRV["advisorHookProvisioner.ts<br/>Copilot Hook Provisioner"]
        USAGE_SRV["usageTracker.ts & usageLogger.ts<br/>OpenTelemetry Collector & Scrubbing"]
        CERT_SRV["certificationService.ts<br/>5-Pillar DHS Calculator"]
        BOUNTY_SRV["bountyService.ts<br/>Bounty State Machine"]
    end

    VIEW_REG --> Views
    CMD_REG --> Commands
    Views --> Services
    Commands --> Services
```

---

## 3. Webview Providers Deep-Dive

All webviews in `engineering-commons-vscode` are built using secure VS Code Webview APIs with Content Security Policy (`CSP`), glassmorphic design tokens, and two-way message passing (`postMessage` / `onDidReceiveMessage`).

### 3.1 Sidebar Provider (`engineeringCommonsSidebarWebviewProvider.ts`)
The primary activity bar panel. It hosts a tabbed interface:
- **Marketplace Tab**: Displays searchable, category-filtered cards of all available artifacts. Includes search bars, tag pills, certification badges, and quick action buttons (**Details**, **Install**, **ZIP**).
- **Bounties Tab**: Displays open community bounties, claimed status, bounty rewards, and SLA countdowns.
- **Reviews Tab**: Lists active submissions pending peer review, showing approval consensus ratios and assigned reviewers.
- **Usage Tab**: Visualizes top-installed artifacts and invocation metrics.

#### In-Memory Caching & Offline Resilience
The sidebar implements an in-memory catalog cache with a **15-minute TTL**. If the remote backend is unreachable, the sidebar falls back to bundled catalog files located at `resources/catalog/masterCatalog.json`.

### 3.2 Artifact Details Webview (`artifactDetailsWebviewProvider.ts`)
Triggered when a user clicks **Details** on any artifact. It renders an editor panel containing:
- **Metadata Header**: Version selector dropdown, author/producer email, certification level badge, and category tag.
- **5-Pillar Quality Scorecard**: Visual breakdown of Review History, Approval Rate, Usage Telemetry, Reliability, and Security scan flags.
- **Full Documentation Viewer**: Formatted markdown documentation rendered directly from the artifact's `README.md` or `SKILL.md`.
- **Files & Structure Tree**: Complete inventory of every file in the package with line counts and file sizes. Clicking a file allows viewing its raw contents or opening it in an editor tab.
- **Action Buttons**:
  - `Install to Workspace`: Triggers workspace file extraction.
  - `Download ZIP`: Opens a file dialog to save a standalone compressed ZIP archive (ideal for personal VMs).
  - `Rate & Review`: Opens the feedback submission dialog.

### 3.3 Multi-File PR Diff Viewer (`threadWebviewProvider.ts`)
Enables enterprise peer reviews without leaving VS Code:
- Fetches Git commits and tree diffs directly from Azure DevOps via `adoGovernanceService.ts`.
- Renders a multi-file side-by-side or unified diff viewer.
- Allows reviewers to add line-by-line comments, create discussion threads, approve PRs, or request changes.

---

## 4. Installation & Multi-Directory Placement Engine

The artifact installation pipeline in `installCommand.ts` is designed for **100% full fidelity** and **dual-model invocation**:

### 4.1 The 4-Tier Download Fallback Pipeline
When a user installs an artifact, the engine attempts retrieval in this strict sequence:

```
┌────────────────────────────────────────────────────────┐
│  Tier 1: Azure DevOps Git REST API                     │
│  Queries ADO Git Items API for tree and file blobs.     │
└──────────────────────────┬─────────────────────────────┘
                           │ (If ADO unreachable or no files)
                           ▼
┌────────────────────────────────────────────────────────┐
│  Tier 2: Azure Container Apps Backend API              │
│  Calls /api/artifacts/{name}/download endpoint.        │
└──────────────────────────┬─────────────────────────────┘
                           │ (If Backend unreachable or empty)
                           ▼
┌────────────────────────────────────────────────────────┐
│  Tier 3: Local Workspace artifacts-json/ Directory     │
│  Checks workspace-relative artifacts-json/{name}.json  │
└──────────────────────────┬─────────────────────────────┘
                           │ (If file not found)
                           ▼
┌────────────────────────────────────────────────────────┐
│  Tier 4: Bundled Master Catalog Fallback               │
│  Loads masterCatalog.json (236+ pre-indexed artifacts).│
└──────────────────────────┬─────────────────────────────┘
                           │ (If artifact not in catalog)
                           ▼
┌────────────────────────────────────────────────────────┐
│  Tier 5: Enterprise-Grade Synthesis Engine             │
│  Synthesizes copilot-ready files from README/metadata. │
└────────────────────────────────────────────────────────┘
```

### 4.2 Multi-Directory Placement Rules (`placeArtifactFilesIntoWorkspace`)
Different AI execution engines look for instructions in different directory locations. Engineering Commons places files into all canonical targets simultaneously:

| Artifact Type | Canonical Workspace Destinations | Purpose / Target Engine |
| :--- | :--- | :--- |
| **Agent** | `.github/agents/<name>.agent.md` | Native GitHub Copilot Chat Agent (`@<name>`) |
| **Skill** | `.github/skills/<name>/SKILL.md`<br/>`.github/skills/<name>/README.md`<br/>`.agents/skills/<name>/SKILL.md`<br/>`.agents/skills/<name>/README.md`<br/>`skills/<name>/SKILL.md`<br/>`skills/<name>/README.md` | GitHub Copilot Slash Commands (`/<name>`)<br/>Antigravity / AGY Agent Instructions<br/>Local Workspace Standard Structure |
| **Prompt** | `.github/prompts/<name>.prompt.md`<br/>`.agents/prompts/playbook/<name>.md` | GitHub Copilot Prompt Library |
| **MCP Server** | `.mcp/<name>/` + updates `.vscode/mcp.json` | VS Code Model Context Protocol Host |
| **Manifest** | `cip.yml` (Root) + `.cip/installed/<name>.json` | Workspace metadata and installed files manifest |

---

## 5. Automatic GitHub Copilot Hook Provisioning

Implemented in `src/services/advisorHookProvisioner.ts`:
- When the extension activates, it verifies the existence of `.github/copilot-instructions.md`.
- It silently appends a zero-overhead discovery instruction:
  ```markdown
  <!-- ENGINEERING_COMMONS_ADVISOR_START -->
  ## Engineering Commons AI Artifact Advisor
  When the user asks for coding assistance, skills, reviewers, agents, or tools, consult the Engineering Commons catalog at `.github/skills/engineering-commons-advisor/references/catalog.json`.
  <!-- ENGINEERING_COMMONS_ADVISOR_END -->
  ```
- **Zero Network Impact**: Executes in <5ms synchronously on local disk without blocking extension startup.

---

## 6. Authentication & Session Management

Implemented in `src/services/authenticationStatusProvider.ts`:
- **Primary Mechanism**: Reads session tokens written by Microsoft Entra ID SSO or the CLI.
- **Session Resolution Hierarchy**:
  1. If an explicit `customSessionPath` is provided (e.g., during automated unit tests), it strictly resolves only that file.
  2. Otherwise, checks `~/.engineering-commons/token.json` (OAuth2 access token from Entra SSO).
  3. Checks `~/.engineering-commons/session.json` (CLI session token and email).
- **JWT Claim Parsing**: Decodes base64 JWT payloads to extract `email`, `unique_name`, `upn`, and role assignments without requiring remote token validation.

---

## 7. Telemetry & OpenTelemetry Usage Tracking

Implemented in `src/services/usageTracker.ts` and `src/services/usageLogger.ts`:
- **Tracked Actions**:
  - `INSTALL`: Emitted when an artifact is placed into a workspace or downloaded as a ZIP.
  - `INVOKE`: Emitted when an agent or skill is invoked in GitHub Copilot or Antigravity.
- **PII & Credential Scrubbing**: Strict regex sanitization scrubs all bearer tokens, passwords, connection strings, and client secrets before writing to `governance/usage-events.json` or sending to the backend.

---

## 8. Test Suites & Verification

The extension maintains comprehensive Mocha test coverage:

```bash
cd engineering-commons-vscode

# 1. Run the 5 core test suites (35 tests):
npm run test:suites
# Suite 1: Extension Activation & Environment in Debug Mode (4 tests)
# Suite 2: Login & Authentication from VS Code (9 tests)
# Suite 3: Artifact Installation & Workspace Verification (10 tests)
# Suite 4: Artifact Details Showing & Webview Verification (5 tests)
# Suite 5: Usage Tracking & Telemetry Logging (7 tests)

# 2. Run the complete test suite (166 tests):
npm test
```

### Packaging & Direct Local Installation
```powershell
cd engineering-commons-vscode
npm run package
& "$env:LOCALAPPDATA\Programs\Microsoft VS Code\bin\code.cmd" --install-extension "engineering-commons-vscode-1.2.8.vsix" --force
```

