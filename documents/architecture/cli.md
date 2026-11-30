# ⌨️ Subsystem Architecture: .NET Cross-Platform CLI Tool

> **Module**: `EngineeringCommonsCli`  
> **Framework**: `.NET 10.0` (Console Application)  
> **Output Binary**: `EngineeringCommonsCli.exe` / `engineering-commons`  
> **Parent System**: Engineering Commons Platform

---

## 1. Executive Summary & Purpose

The **Engineering Commons CLI** (`EngineeringCommonsCli`) is a high-performance, cross-platform command-line tool built on .NET 10. It serves two distinct architectural roles:
1. **Developer Terminal Interface**: Allows engineers to discover, install, certify, review, and publish AI artifacts without opening VS Code or a web browser.
2. **Headless Automation & Extension Worker**: Acts as the local execution engine invoked by the VS Code extension for operations requiring elevated system or file I/O capabilities.

### Core Capabilities
- **Fast Execution**: Single-file compiled native binary (`PublishSingleFile=true`) with near-instant startup.
- **Offline Cache**: Local SQLite caching (`cip.db`) ensures continuous operation even when remote APIs are temporarily unreachable.
- **Unified Governance**: Shared RBAC and 5-Pillar certification models aligned identically with the backend API and VS Code extension.

---

## 2. Command Architecture & Routing

All command parsing and dispatching is coordinated through `Program.cs`:

```mermaid
flowchart TD
    CLI["engineering-commons <command> [options]"]
    ROUTER["Program.cs Command Dispatcher"]
    CLI --> ROUTER

    subgraph CoreCommands["Core Discovery & Installation"]
        INSTALL["InstallCommand.cs<br/>install <name> [--version <v>]"]
        LIST["ListCommand.cs<br/>list [--category <c>] [--filter <f>]"]
        VERSIONS["ListVersionsCommand.cs<br/>list-versions <name>"]
        STATUS["StatusCommand.cs<br/>status [--verbose]"]
    end

    subgraph GovernanceCommands["Governance & Review Engine"]
        REVIEW["ReviewCommand.cs<br/>review <id> [--approve/reject]"]
        BOUNTY["BountyCommand.cs<br/>bounty [list/claim/complete]"]
        CERT["CertificationCommand.cs<br/>certify <name> [--dhs]"]
        ACCESS["AccessCommand.cs<br/>access [request/approve]"]
        VIS["VisibilityCommand.cs<br/>visibility <name> [--public/private]"]
    end

    subgraph PublishingCommands["Contribution & Identity"]
        LOGIN["LoginCommand.cs<br/>login [--email <e>] [--sso]"]
        CONTRIB["ContributeCommand.cs<br/>contribute <path>"]
        USE["UseCommand.cs<br/>use <name> [--source <src>]"]
    end

    ROUTER --> CoreCommands
    ROUTER --> GovernanceCommands
    ROUTER --> PublishingCommands
```

---

## 3. Comprehensive Command Reference

### 3.1 `install` — Install Artifact to Workspace
Installs the specified AI artifact into the current workspace, placing files into `.github/agents/`, `.github/skills/`, and `.agents/skills/`.
```bash
# Install latest certified version
engineering-commons install git-auto-commit

# Install specific version
engineering-commons install architecture-reviewer --version 1.2.0

# Install with custom workspace root
engineering-commons install csharp-reviewer --workspace "C:\Projects\MyProject"
```

### 3.2 `list` — Browse Catalog
Queries and filters the catalog of certified enterprise AI artifacts.
```bash
# List all artifacts
engineering-commons list

# Filter by type or category
engineering-commons list --category "Code Review"
engineering-commons list --type agent
engineering-commons list --type skill
```

### 3.3 `login` — Authenticate Session
Authenticates the user and writes an encrypted session file to `~/.engineering-commons/session.json`.
```bash
# Interactive Entra ID SSO login
engineering-commons login --sso

# Direct credential login
engineering-commons login --email developer@company.com --password "SecurePassword123"
```

### 3.4 `bounty` — Manage Community Bounties
Lists, claims, or completes community development and review bounties.
```bash
# List all open bounties
engineering-commons bounty list

# Claim a bounty
engineering-commons bounty claim --id BTY-2026-042

# Submit completed work for bounty
engineering-commons bounty complete --id BTY-2026-042 --pr 184
```

### 3.5 `review` — Peer Review & Approval
Executes peer review workflows on submitted artifacts.
```bash
# View pending reviews
engineering-commons review list

# Approve a submission
engineering-commons review approve --id REV-1092 --comment "Validated Conventional Commit rules."

# Request revisions
engineering-commons review reject --id REV-1092 --reason "Missing unit tests for edge cases."
```

### 3.6 `certify` — Evaluate Certification Score
Calculates the 5-Pillar Dynamic Health Score (DHS) for an artifact.
```bash
engineering-commons certify git-auto-commit
```
**Sample Output**:
```
Artifact: git-auto-commit (v1.4.0)
----------------------------------------
[✓] Pillar 1 (Review History):       12 Approved Reviews
[✓] Pillar 2 (Approval Consensus):   96.0% (Threshold: 80%)
[✓] Pillar 3 (Adoption Telemetry):   412 Installs | 1,840 Invocations
[✓] Pillar 4 (Reliability):          99.4% Crash-Free
[✓] Pillar 5 (Security Scanning):    0 Vulnerabilities | 0 Secret Leaks
----------------------------------------
Dynamic Health Score (DHS):          97.8 / 100
Status:                              CERTIFIED (Level 3 - Enterprise Production)
```

### 3.7 `contribute` — Package & Submit Artifact
Validates local `cip.yml`, bundles source files, and creates a submission PR in Azure DevOps.
```bash
engineering-commons contribute ./my-new-skill
```

### 3.8 `status` — System & Authentication Health
Inspects the active session, token validity, connected backend URL, and workspace configuration.
```bash
engineering-commons status
```

---

## 4. Local Storage & Session State Architecture

The CLI maintains state across two physical locations on disk:

### 4.1 Global User Session (`~/.engineering-commons/`)
- `session.json`: Contains active user identity, email, assigned role (`Admin`, `Reviewer`, `Producer`, `Consumer`), and session token.
- `token.json`: Holds OAuth2 Bearer token obtained from Microsoft Entra ID.

### 4.2 Local Workspace Database (`cip.db`)
- SQLite database generated via Entity Framework Core.
- Stores local cached copies of:
  - `artifacts`: Catalog metadata and file references.
  - `usage_events`: Batched offline telemetry events awaiting synchronization with the backend.
  - `reviews`: Local review cache.

---

## 5. Building, Testing & Publishing

### 5.1 Local Build
```powershell
cd EngineeringCommonsCli

# Restore NuGet dependencies
dotnet restore

# Build in Debug mode
dotnet build

# Run directly from source
dotnet run -- status
```

### 5.2 Running CLI Unit Tests
```powershell
cd EngineeringCommonsCli.Tests
dotnet test
```

### 5.3 Publishing Single-File Binary for Distribution
To bundle the CLI into the `engineering-commons-vscode/resources/bin/` folder for extension distribution:
```powershell
cd EngineeringCommonsCli

# Windows x64 Single-File Executable
dotnet publish -c Release -r win-x64 --self-contained -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o ../engineering-commons-vscode/resources/bin

# Linux x64
dotnet publish -c Release -r linux-x64 --self-contained -p:PublishSingleFile=true -o ../publish/linux-x64

# macOS ARM64 (Apple Silicon)
dotnet publish -c Release -r osx-arm64 --self-contained -p:PublishSingleFile=true -o ../publish/osx-arm64
```

