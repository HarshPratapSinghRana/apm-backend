# 🛡️ Subsystem Architecture: 5-Pillar Certification Layer

> **Module**: `CertificationService.cs` / `certificationService.ts`  
> **Algorithm**: Dynamic Health Score (DHS) Multi-Factor Evaluation  
> **Parent System**: Engineering Commons Platform

---

## 1. Executive Summary & Purpose

The **5-Pillar Certification Engine** provides automated, continuous quality assurance and trust verification for all AI artifacts registered in Engineering Commons. 

In traditional package managers (npm, PyPI), quality is unmonitored after publish, leading to package hallucination, security vulnerabilities, or abandoned code. Engineering Commons solves this by calculating an objective, continuous **Dynamic Health Score (DHS)** for every artifact based on real code reviews, community approval consensus, verified adoption telemetry, crash-free operational stability, and automated secret scanning.

---

## 2. The 5 Certification Pillars

```mermaid
flowchart TD
    subgraph Engine["5-Pillar AI Artifact Certification Engine"]
        P1["Pillar 1: Review History<br/>Weight: 20%"]
        P2["Pillar 2: Approval Consensus<br/>Weight: 25%"]
        P3["Pillar 3: Real Adoption Telemetry<br/>Weight: 20%"]
        P4["Pillar 4: Operational Reliability<br/>Weight: 20%"]
        P5["Pillar 5: Security & Secret Scanning<br/>Weight: 15%"]
    end

    CALC["Dynamic Health Score (DHS) Engine<br/>Score = Σ (Pillar_Score × Weight)"]
    
    P1 --> CALC
    P2 --> CALC
    P3 --> CALC
    P4 --> CALC
    P5 --> CALC

    subgraph Badges["Certification Badge Tiers"]
        L3["🏆 Level 3: Enterprise Certified (DHS ≥ 85%)<br/>Full Production Deployment Allowed"]
        L2["🥈 Level 2: Verified (DHS ≥ 70%)<br/>Standard Team Usage"]
        L1["🥉 Level 1: Community (DHS ≥ 50%)<br/>Experimental / Sandbox"]
        REVOKE["⚠️ Rejected / Under Review (DHS < 50%)<br/>Blocked from Installation"]
    end

    CALC --> Badges
```

---

## 3. Detailed Pillar Specifications & Mathematical Formulas

### Pillar 1: Peer Review History ($P_1$)
- **Objective**: Ensure every artifact has been reviewed by certified peer engineers.
- **Metrics**: Count of completed peer reviews in the system.
- **Score Formulation**:
  $$P_1 = \min\left(100, \frac{\text{Approved Reviews}}{\text{Target Reviews (Default: 3)}} \times 100\right)$$
- **Gate**: An artifact with zero reviews receives $P_1 = 0$ and cannot exceed Level 1.

### Pillar 2: Approval Rate & Consensus ($P_2$)
- **Objective**: Measure the consensus agreement among reviewers.
- **Formula**:
  $$P_2 = \frac{\text{Approved Reviews}}{\text{Approved Reviews} + \text{Rejected Reviews}} \times 100$$
- **Threshold**: Requires $\ge 80\%$ approval rate. If an artifact receives multiple rejections, $P_2$ drops sharply.

### Pillar 3: Real Adoption & Usage Telemetry ($P_3$)
- **Objective**: Reward artifacts with real-world developer traction while forbidding fabricated or synthetic data.
- **Data Source**: Aggregated from `governance/usage-events.json` and backend OpenTelemetry events.
- **Formula**:
  $$P_3 = \left(0.4 \times \min(100, \text{Installs} \times 10)\right) + \left(0.4 \times \min(100, \text{Invocations} \times 5)\right) + \left(0.2 \times \min(100, \text{Unique Users} \times 20)\right)$$

### Pillar 4: Operational Reliability & Crash-Free Rate ($P_4$)
- **Objective**: Guarantee that the agent, skill, or tool executes cleanly without unhandled runtime exceptions.
- **Formula**:
  $$P_4 = \max\left(0, 100 - (\text{Runtime Crashes} \times 10) - (\text{Rejected PR Iterations} \times 5)\right)$$
- **Default Baseline**: $95.0\%$.

### Pillar 5: Security, Quality & Secret Leak Scanning ($P_5$)
- **Objective**: Zero tolerance for committed secrets, credentials, API keys, or invalid schemas.
- **Enforcement**:
  - Automated `Gitleaks` scan execution against all source files in the package.
  - Manifest (`cip.yml`) validation against the JSON schema.
- **Formula**:
  $$P_5 = \begin{cases} 
  100 & \text{if Critical Vulnerabilities} = 0 \text{ and Secret Leaks} = 0 \\
  0 & \text{if any Secret Leak or Critical Vulnerability is detected}
  \end{cases}$$
> **Hard Veto Rule**: If $P_5 = 0$, the overall DHS is immediately overridden to $0.0$, and the artifact is quarantined.

---

## 4. Overall Dynamic Health Score (DHS) Calculation

The composite **Dynamic Health Score (DHS)** is calculated as a weighted linear combination:

$$\text{DHS} = (0.20 \times P_1) + (0.25 \times P_2) + (0.20 \times P_3) + (0.20 \times P_4) + (0.15 \times P_5)$$

### Badge Tier Matrix

| Tier | Badge | Minimum DHS | Permitted Usage |
| :--- | :--- | :---: | :--- |
| **Level 3** | **Enterprise Certified** | $\ge 85.0\%$ | Approved for mission-critical enterprise production environments. |
| **Level 2** | **Verified** | $\ge 70.0\%$ | Recommended for departmental and internal team projects. |
| **Level 1** | **Community Tested** | $\ge 50.0\%$ | Suitable for experimental, sandbox, and pilot evaluations. |
| **Uncertified**| **Pending Review** | $< 50.0\%$ | Flagged with warnings in marketplace; requires further review. |

---

## 5. UI Presentation & Real-Time Inspection

In the VS Code Extension, users can inspect the real-time breakdown of any artifact's certification by clicking the **Details** button. 

The **5-Pillar Scorecard** renders an interactive radar and progress visual showing the exact score of each pillar, total downloads, recorded invocations, and review consensus percentage.

