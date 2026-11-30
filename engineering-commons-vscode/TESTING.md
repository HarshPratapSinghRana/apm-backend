# Engineering Commons VS Code Extension Test Suites & Debug Guide

This guide describes how to run and debug the automated test suites for the Engineering Commons VS Code Extension. The test suites allow you to launch the extension in **Debug Mode** (VS Code Extension Development Host) and verify each core functionality.

---

## 📋 Overview of Test Suites

The test suites are located in `engineering-commons-vscode/test/suite/`:

| Suite | File | What It Tests |
| :--- | :--- | :--- |
| **Suite 1: Extension Activation** | `test/suite/extensionActivation.test.ts` | Extension presence, activation in debug host, registered commands in VS Code, and configuration defaults. |
| **Suite 2: Login & Authentication** | `test/suite/login.test.ts` | Login command registration, CLI credential login, Microsoft Entra ID Device Code SSO parameters, session file persistence (`~/.engineering-commons/session.json`), JWT claims decoding (email/roles), auth event emission (`onDidChangeAuthentication`), unauthenticated protection, and logout. |
| **Suite 3: Artifact Installation** | `test/suite/install.test.ts` | Install & DownloadZip commands, workspace file placement (`.github/agents/`, `.agents/skills/`, `.github/prompts/`, `.mcp/`), disk verification (`checkArtifactInstallation`), ZIP download buffer generation for Personal VM, unauthenticated blocking, and CLI error handling. |
| **Suite 4: Artifact Details** | `test/suite/artifactDetails.test.ts` | Details command registration, clicking tree items opens details without silent install, metadata resolution (name, type, version, description, author), available versions list, files preview tree, certification badge and composite score, and Webview CSP header verification. |
| **Suite 5: Usage Tracking & Logging** | `test/suite/usageTrackingAndLogging.test.ts` | Usage tracker provider routing (VS Code, Copilot, Claude, Antigravity), tracking `INSTALL`, `DOWNLOAD`, `USE`, `ACTIVATED` events, strict credential sanitization (stripping tokens/passwords/PATs), offline backend non-blocking resilience, and Copilot agent debug log collection. |

---

## 🚀 How to Run in Debug Mode (VS Code UI)

You can launch and debug these tests directly from VS Code:

1. Open the project folder in **VS Code**.
2. Switch to the **Run & Debug** panel (`Ctrl + Shift + D` or `Cmd + Shift + D`).
3. Open the configuration dropdown at the top. You will see:
   - **`Extension Tests (All Suites - Debug Mode)`**: Runs all 5 test suites inside the Extension Development Host.
   - **`Debug Test Suite: Login & Auth`**: Targets and debugs Suite 2 (Login & Auth).
   - **`Debug Test Suite: Install Artifacts`**: Targets and debugs Suite 3 (Installation).
   - **`Debug Test Suite: Artifact Details`**: Targets and debugs Suite 4 (Artifact Details).
   - **`Debug Test Suite: Usage Tracking & Logging`**: Targets and debugs Suite 5 (Telemetry & Logging).
   - **`Run Engineering Commons Extension`**: Launches the extension normally in an interactive debug window.
4. Press **`F5`** (or click the green Play button).
5. VS Code will:
   - Compile the TypeScript code (`npm run compile`).
   - Launch a new **Extension Development Host** window in debug mode.
   - Attach the debugger so any **breakpoints** you set in `src/**/*.ts` or `test/suite/**/*.ts` are hit!
   - Output colored test progress and assertions directly into the **Debug Console** (`Ctrl + Shift + Y`).

---

## 💻 How to Run from Terminal / CLI

You can also run the test suites directly from the terminal inside `engineering-commons-vscode/`:

```powershell
# 1. Run all 5 comprehensive test suites (fast in-process runner)
npm run test:suites

# 2. Run existing unit tests
npm test

# 3. Run full headless integration runner (using @vscode/test-electron)
npm run test:integration
```

---

## 🔍 How to Filter Tests When Debugging

The test runner in `test/index.ts` supports the `MOCHA_GREP` environment variable. To debug a specific test name or description:
1. Open `.vscode/launch.json`.
2. Under your desired test configuration, add or modify the `"env"` block:
   ```json
   "env": {
     "MOCHA_GREP": "JWT"
   }
   ```
3. Press **`F5`** to debug only tests matching that keyword.
