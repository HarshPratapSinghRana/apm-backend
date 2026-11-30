# 🏆 Subsystem Architecture: Peer Review & Bounty Workflow Engine

> **Module**: `BountyService.cs` / `bountyService.ts` / `threadWebviewProvider.ts`  
> **Workflow**: Multi-File PR Diff Viewer & Community Incentive Engine  
> **Parent System**: Engineering Commons Platform

---

## 1. Executive Summary & Purpose

The **Peer Review & Bounty Workflow Engine** drives enterprise quality control, collaboration, and crowdsourced contribution across Engineering Commons. 

Rather than relying on a small centralized gatekeeper team, Engineering Commons incentivizes developers across the enterprise to build, review, and test AI artifacts through **Community Bounties** and **Peer Code Reviews**. Reviewers examine submissions using a native **Multi-File Side-by-Side Git PR Diff Viewer** directly inside VS Code, complete with line-level threaded comments, approval voting, and automated SLA enforcement.

---

## 2. Bounty Lifecycle & State Machine

```mermaid
stateDiagram-v2
    [*] --> Open: Admin / Lead creates Bounty with rewards & requirements
    
    Open --> Claimed: Producer claims Bounty (sets in-progress lock)
    Claimed --> Open: Producer relinquishes or claims SLA expires
    
    Claimed --> InReview: Producer submits PR with implementation
    
    state InReview {
        [*] --> SideBySideDiff: Reviewer inspects multi-file git diff
        SideBySideDiff --> LineComments: Reviewer adds line feedback
        LineComments --> ChangesRequested: Revisions needed (Iterates back to Producer)
        ChangesRequested --> SideBySideDiff: Producer pushes revised commit
        LineComments --> Approved: Reviewer casts Approved vote
    }

    InReview --> InTesting: Review approved; automated testing & static analysis
    InTesting --> Completed: Tests pass; Bounty reward granted; Merged to main
    InTesting --> InReview: Test failures detected

    Completed --> [*]
```

---

## 3. Bounty States & Transitions

| State | Who Acts? | Action & Transition Rules |
| :--- | :--- | :--- |
| **`Open`** | Producer | Any eligible developer can browse open bounties and click **Claim Bounty**. |
| **`Claimed`** | Producer | The claimer is granted an exclusive development window (e.g., 7 days). |
| **`InReview`** | Reviewer | The producer submits an artifact PR. Assigned reviewers inspect file diffs and submit feedback. |
| **`InTesting`** | System | Automated test suites and Gitleaks secret scanners validate the build. |
| **`Completed`** | System / Admin | The PR is merged to `main`, certification is recalculated, and bounty points/attribution are awarded. |

---

## 4. Multi-File Side-by-Side PR Diff Viewer (`threadWebviewProvider.ts`)

Built directly into the VS Code extension webview to deliver a first-class review experience without external browser tools:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ 🔍 Review PR #142: git-auto-commit (v1.4.0)                                │
│ Status: InReview  |  Author: harsh.rana@company.com  |  Due: In 28 Hours     │
├──────────────────────────────────────┬──────────────────────────────────────┤
│ Modified Files (2)                   │ Line Diff: skills/git-auto-commit/SKILL.md│
│ ├── skills/git-auto-commit/SKILL.md  │ 12 - # git-auto-commit Skill         │
│ └── skills/git-auto-commit/README.md │ 12 + # Git Auto-Commit & Changelog   │
│                                      │ 13 +                                 │
│                                      │ 14 + ## 🎯 Role & Persona Directives │
│                                      ├──────────────────────────────────────┤
│                                      │ 💬 Review Comment on Line 14:        │
│                                      │ "Excellent role description. Clear." │
│                                      │   -- reviewer@company.com            │
├──────────────────────────────────────┴──────────────────────────────────────┤
│ [✓ Approve Submission]     [⚠️ Request Revisions]     [💬 Add General Note]  │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Features of the Diff Viewer
1. **Multi-File Tree**: Inspect all added, modified, and deleted files in the submission.
2. **Side-by-Side & Unified Toggle**: View changes split side-by-side or unified inline.
3. **Threaded Line Comments**: Click any line number to attach a review comment or reply to existing threads.
4. **Approval Consensus**: Shows real-time tally of reviewer votes against the required threshold.

---

## 5. SLA Monitoring & Escalation (`SlaMonitoringBackgroundService.cs`)

To prevent review bottlenecks and abandoned bounties, the backend runs a continuous SLA daemon:
- **Execution Interval**: Every 60 minutes.
- **Review SLA**: 48 hours from submission.
- **Warning Threshold**: When $\le 12$ hours remain, an automated reminder is dispatched to assigned reviewers via Microsoft Graph API.
- **Breach Escalation**: If the SLA lapses, the review is automatically escalated to the **Admin** queue for priority triage.

---

## 6. Persistence & Data Structures

Bounties and reviews are persisted in two synchronized tiers:

### 6.1 Governance JSON Storage
- `governance/bounties.json`: Active and historical bounty definitions.
- `governance/review-threads.json`: Top-level file and line discussion threads.
- `governance/review-comments.json`: Individual author replies and timestamps.

### 6.2 Relational Database Schema
Persisted in `engineering-commons.db` via EF Core:
- `Reviews`: Core review metadata, target branch, submitter, and status.
- `ReviewThreads`: Foreign-keyed to review with file path and anchor line.
- `ReviewComments`: Author email, markdown content, and resolution state.

