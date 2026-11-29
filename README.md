# License: MIT © Erik Sturesson

# 🛡️ Security Reporter

> Security and quality reporter for Node.js projects

Security and quality reporting for Node.js projects — local scans that produce terminal output and shareable artifacts.

**IMPORTANT:** Add `/reports` to your project's `.gitignore` to avoid committing generated reports (e.g. `reports/security-report.json`, `reports/security-report.pdf`).

![npm version](https://img.shields.io/npm/v/security-reporter)
![npm downloads (monthly)](https://img.shields.io/npm/dm/security-reporter)
![npm license](https://img.shields.io/npm/l/security-reporter)

Install

Requires Node.js 22.12.0 or newer. Node.js 22, 24 and 26 are verified by CI. Older Node.js runtimes are no longer supported by the upgraded PDF rendering dependency.

```bash
# Global (run `security-reporter` directly)
npm install -g security-reporter

# Or add to your project
npm install --save-dev security-reporter

# Or run once with npx
npx security-reporter
```

Quickstart

1. From your project root run a scan:

```bash
# Run once
npx security-reporter

# Or via package.json script
npm run report
```

2. Open generated reports in `reports/`:

- `reports/security-report.json` — machine-readable JSON
- `reports/security-report.html` — human-friendly HTML
- `reports/security-report.pdf` — printable PDF

3. See how a project trends over time, or get an overview across every repo you've scanned on this machine:

```bash
npx security-reporter dashboard
```

Highlights

- Local scans across the **whole project** (not just a `src/` folder — works with `app/`, `lib/`, flat repos, and monorepos): `npm audit`, secret scanning, dependency and license checks, unused/duplicate/outdated dependency analysis, circular import detection, and Dockerfile checks when a Dockerfile is present.
- Outputs: terminal, JSON, HTML and PDF
- **Cross-repo history**: every scan is recorded locally (counts only, never file contents or secrets) so `security-reporter dashboard` can show every project you've scanned, its last status, and the trend since its previous scan. Opt out per-run with `--no-history`, or point the history store elsewhere with `SECURITY_REPORTER_HOME`.
- Scans run locally by default; no data is transmitted externally. `.env`, `.env.*` and other supported files are scanned locally. Secret findings contain relative file, line, type and a fixed redaction marker, never raw source snippets.

  Note: optional registry/network checks are disabled by default. Some underlying tools (for example `npm audit`) may contact the npm registry when run.

See the full changelog for recent changes and release notes: [CHANGELOG.md](CHANGELOG.md).

CI and sharing reports

The library's CI verifies Node.js 22, 24 and 26, installs the packed CLI in a clean consumer, runs its tests without watch mode, and audits the committed lockfile. Use `npm run test:watch` for interactive development.

When scanning a project, treat all generated reports as sensitive until reviewed. Do not upload reports from private projects to public CI, public issues or public artifact storage. Use private, access-controlled report delivery for management reporting. A report describes the checks that actually ran; it does not certify absence of security risk.

See the full changelog in [CHANGELOG.md](CHANGELOG.md).

### Configuration trust boundary

Automatic configuration uses JSON. An auto-discovered `security-reporter.config.js` is rejected unless `--allow-js-config` is explicitly supplied for a trusted project; migrate to `.securityrc.json` or use `--config path/to/config.json`. This intentionally changes previous implicit JavaScript execution. The flag permits arbitrary code with your process privileges; this is not a sandbox. Use an isolated least-privilege environment for untrusted projects and review config options before enabling scans that run external tools.

### Choose scan scope

Use `--no-security`, `--no-quality`, `--no-docker`, or `--no-tests` to skip an entire category, including its subprocesses. In JSON config or the library API, set `enabled: false` inside the relevant `security`, `quality`, `docker` or `tests` object. CLI opt-outs take precedence. Skipped groups are explicitly reported; a fully skipped run is not a passed scan. `--strict` returns nonzero for warnings or an entirely skipped scan. Other skipped checks (for example absent Dockerfile) do not alone fail a partial scan.

The npm audit check reports **unknown / warning** if npm cannot run or returns malformed or inconsistent results. Missing npm lockfiles are explicitly skipped; only a successful, complete audit with zero findings can pass. Registry error text and raw subprocess output are not included in reports.

Secret patterns are built into the tool; project-local `config/patterns.json` no longer overrides them (arbitrary regex and suppression risk). Comments and examples are scanned too. Pattern matches are potential secrets, not proof of valid credentials; review locally. Large files, excluded directories, symlinks and unsupported file types are outside the scan coverage.

Secret scan coverage counts files read, unreadable files, inaccessible entries, oversized files, depth-limited directories, deliberately excluded directories, skipped symlinks and unsupported files. An unexpected gap (inaccessible, oversized, depth-limited, unreadable or no files read) produces a warning, or an incomplete note alongside detected findings. Policy exclusions remain excluded, not failures. Counts describe entries encountered, not files inside excluded directories. No skipped paths or raw contents are emitted by the coverage counters.

HTML/PDF reports open with a management summary and up to five priority actions, based on failed checks and warnings. Each action shows the finding, suggested next step and verification reminder; full details follow. The report describes check scope and is not a security certification or a live-deployment assessment.

### Docker hardening

The default final Dockerfile stage is checked for an explicitly selected root user. A non-zero numeric UID can pass the static check; named or inherited external users, variable expressions and unsupported Dockerfile constructs are not assessed. This does not prove which UID runs in production: deployment overrides and alternate build targets must be reviewed separately. The report includes the observation, impact, action, evidence and runtime verification. Dockerfile EXPOSE does not imply a published port. No live Docker inspection or automatic remediation is performed.

### Declarative hardening

Inspect root Compose files and `.github/workflows/*.yml`/`.yaml` for explicit high-privilege settings: `privileged: true`, host network/PID modes, explicit wildcard host port bindings, and GitHub Actions `permissions: write-all`. These are review recommendations, not proof of exploitable vulnerabilities. Only local, bounded YAML documents are read; aliases, custom tags, unparseable documents, unsupported inheritance and omitted defaults are not resolved. No workflow execution, Docker invocation, network inspection, external includes or automatic remediation. Only named settings and relative locations are reported, never raw YAML values. The already locked YAML parser is declared directly so consumer installs do not rely on a transitive dependency.

Reports identify the scanned package by its declared name/version, read from the selected project root without executing or loading project modules. If unavailable or invalid, identity is omitted rather than guessed. No absolute project path is added to report metadata. HTML/PDF, JSON and Markdown include per-area check counts where available, not scores or certification. Package version is not the deployed version.

### Preview the report

Pull request CI provides a short-lived `synthetic-report-preview` artifact with HTML, PDF, JSON and page images when the PDF rasterizer is available. The example is a fixed fictional fixture, not a real scan. To generate it locally after building, run `node tools/generate-report-preview.cjs /path/to/dedicated-preview-directory` with a supported browser available. Never upload actual private scan reports to public CI.

### Release and test evidence

Test/build checks inspect configuration in the selected project root; they do not execute tests or builds and do not verify passing tests or coverage. Optional package dry-run uses `npm pack --dry-run --ignore-scripts` and omits raw command output from the report. CI and release verification install the actual tarball in a clean consumer and audit the resulting production dependency tree as well as the repository lockfile. A High/Critical finding blocks release; Moderate findings remain visible.

### Unused dependency review (2.0)

The previous archived depcheck analyzer is replaced with bounded static JavaScript/TypeScript parsing using Babel. It reviews direct dependencies and devDependencies in the root package, detects literal imports/re-exports/require/dynamic imports, and treats mentions in scripts, configuration and other string literals conservatively as possible use. `quality.allowUnused` accepts exact package names (not glob patterns). Reports identify **possible removal candidates**, never verified unused packages; review plugins, CLI aliases, generated code and runtime loading before removal. Workspaces, unsupported source syntax, dynamic module specifiers, read failures and scan limits are explicitly not fully assessed. No project modules, scripts or config are executed by this check. Other checks have their own trust boundaries.

### Package inventory verification

Both CI and the release workflow validate the npm pack file inventory before accepting a tarball. Only compiled JavaScript/declarations, README, changelog, security policy, license and package metadata may ship; test fixtures, reports, source maps, environment files and unrelated files fail the gate. The published GitHub release includes the SBOM and SHA256SUMS for the verified archive and SBOM. These checks verify packaging, not that all compiled code is free of sensitive data.
