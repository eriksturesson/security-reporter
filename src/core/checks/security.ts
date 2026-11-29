import { SecurityConfig, CheckResult, ProjectType } from "../../interfaces/Types";
import * as fs from "fs";
import * as path from "path";
import { getProjectRoot } from "../utils/project-root";
import { walkProjectFiles, countProjectFiles, SOURCE_FILE_EXTENSIONS } from "../utils/fs-scanner";
import { spawnCommand, sanitizeNpmOutput, safeParseJSON } from "../utils/process";

/**
 * Run all security-related checks
 */
export const runSecurityChecks = async (config: SecurityConfig, projectType: ProjectType): Promise<CheckResult[]> => {
  const checks = [
    checkNpmAudit(config),
    checkSecrets(config),
    checkEnvFiles(projectType),
    checkLicenses(config),
    checkPackagePublishSafety(),
    checkLockfilePresence(),
    checkNpmScripts(),
    checkPublishDryRun(config),
    checkSbomGeneration(config),
    checkTyposquatting(config),
  ];

  return Promise.all(checks);
};

/**
 * Check package.json publish safety
 */
const checkPackagePublishSafety = async (): Promise<CheckResult> => {
  try {
    const pkgPath = path.join(getProjectRoot(), "package.json");
    if (!fs.existsSync(pkgPath)) {
      return {
        name: "publish safety",
        status: "skip",
        severity: "info",
        message: "No package.json found",
      };
    }

    const pkgContent = fs.readFileSync(pkgPath, "utf-8");

    let pkg: any;
    try {
      pkg = safeParseJSON(pkgContent, "package.json");
    } catch (parseError: any) {
      // Handle large or invalid package.json
      if (parseError.message.includes("too large")) {
        return {
          name: "publish safety",
          status: "fail",
          severity: "error",
          message: "package.json is too large",
          details: parseError.message,
          suggestions: ["Reduce package.json size", "Remove unnecessary content"],
        };
      }
      throw parseError; // Re-throw other errors
    }

    const suggestions: string[] = [];
    if (pkg.private === true) {
      return {
        name: "publish safety",
        status: "pass",
        severity: "info",
        message: "Package is marked private",
      };
    }

    if (!pkg.files || (Array.isArray(pkg.files) && pkg.files.length === 0)) {
      suggestions.push("Add a 'files' allowlist in package.json to control published files");
    }

    if (!pkg.name) {
      suggestions.push("Set a package name in package.json before publishing");
    }

    suggestions.push("Run 'npm publish --dry-run' before releasing to verify package contents");

    return {
      name: "publish safety",
      status: suggestions.length > 0 ? "warn" : "pass",
      severity: suggestions.length > 0 ? "warning" : "info",
      message: suggestions.length > 0 ? "Publish safety checks recommend changes" : "Publish settings look good",
      details: {
        name: pkg.name,
        private: pkg.private,
        files: pkg.files,
      },
      suggestions,
    };
  } catch (error: any) {
    return {
      name: "publish safety",
      status: "fail",
      severity: "error",
      message: "Could not evaluate publish safety",
      details: error.message,
    };
  }
};

/**
 * Check for presence of lockfile
 */
const checkLockfilePresence = async (): Promise<CheckResult> => {
  try {
    const lockFiles = ["package-lock.json", "yarn.lock", "pnpm-lock.yaml"];
    const found = lockFiles.filter((f) => fs.existsSync(path.join(getProjectRoot(), f)));

    if (found.length === 0) {
      return {
        name: "lockfile",
        status: "warn",
        severity: "warning",
        message: "No lockfile found",
        details: { checked: lockFiles },
        suggestions: [
          "Commit a lockfile (package-lock.json/yarn.lock/pnpm-lock.yaml)",
          "Use 'npm ci' in CI for reproducible installs",
        ],
      };
    }

    return {
      name: "lockfile",
      status: "pass",
      severity: "info",
      message: `Lockfile present: ${found.join(", ")}`,
      details: { found },
    };
  } catch (error: any) {
    return {
      name: "lockfile",
      status: "fail",
      severity: "error",
      message: "Could not check lockfile",
      details: error.message,
    };
  }
};

/**
 * Check for risky npm lifecycle scripts
 */
const checkNpmScripts = async (): Promise<CheckResult> => {
  try {
    const pkgPath = path.join(getProjectRoot(), "package.json");
    if (!fs.existsSync(pkgPath)) {
      return {
        name: "npm scripts",
        status: "skip",
        severity: "info",
        message: "No package.json found",
      };
    }

    const pkgContent = fs.readFileSync(pkgPath, "utf-8");
    const pkg = safeParseJSON(pkgContent, "package.json");
    const scripts = pkg.scripts || {};

    const risky = ["preinstall", "install", "postinstall", "prepare"].filter((s) => scripts[s]);

    if (risky.length > 0) {
      return {
        name: "npm scripts",
        status: "warn",
        severity: "warning",
        message: `Found lifecycle scripts: ${risky.join(", ")}`,
        details: { scripts: risky },
        suggestions: [
          "Avoid running untrusted scripts during install",
          "Consider using --ignore-scripts in CI or allowlist scripts",
          "Review script contents for unexpected network or file operations",
        ],
      };
    }

    return {
      name: "npm scripts",
      status: "pass",
      severity: "info",
      message: "No risky lifecycle scripts detected",
    };
  } catch (error: any) {
    return {
      name: "npm scripts",
      status: "fail",
      severity: "error",
      message: "Could not inspect npm scripts",
      details: error.message,
    };
  }
};

/**
 * FIX #1: Run npm audit with spawn instead of exec for security
 * FIXED: Command injection vulnerability
 */
const auditUnavailable = (): CheckResult => ({
  name: "npm audit",
  status: "warn",
  severity: "warning",
  message: "npm audit could not be verified; vulnerability status is unknown",
  suggestions: ["Check npm availability, lockfile and registry connectivity, then rerun npm audit"],
});

const missingAuditLock = (): CheckResult => ({
  name: "npm audit",
  status: "skip",
  severity: "info",
  message: "No package-lock.json found; vulnerabilities were not assessed",
  suggestions: ["Create a lockfile in a trusted environment and rerun npm audit"],
});

const auditSeverities = ["info", "low", "moderate", "high", "critical"] as const;
const isRecord = (value: unknown): value is Record<string, any> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Interpret only a complete npm audit v2 report, never raw command errors. */
export const interpretNpmAudit = (stdout: string, exitCode: number): CheckResult => {
  if (exitCode !== 0 && exitCode !== 1) return auditUnavailable();
  const json = sanitizeNpmOutput(stdout);
  if (!json) return auditUnavailable();
  try {
    const audit: unknown = JSON.parse(json);
    if (!isRecord(audit)) return auditUnavailable();
    if (audit.error) {
      return isRecord(audit.error) && audit.error.code === "ENOLOCK" ? missingAuditLock() : auditUnavailable();
    }
    if (audit.auditReportVersion !== 2 || !isRecord(audit.metadata) ||
        !isRecord(audit.metadata.vulnerabilities) || !isRecord(audit.vulnerabilities)) return auditUnavailable();

    const counts = audit.metadata.vulnerabilities;
    if (!auditSeverities.every(level => Number.isSafeInteger(counts[level]) && counts[level] >= 0)) return auditUnavailable();
    const total = auditSeverities.reduce((sum, level) => sum + counts[level], 0);
    if (!Number.isSafeInteger(total) || counts.total !== total) return auditUnavailable();

    const packages = Object.entries(audit.vulnerabilities);
    const observed = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
    for (const [, entry] of packages) {
      if (!isRecord(entry) || !auditSeverities.includes(entry.severity)) return auditUnavailable();
      observed[entry.severity as keyof typeof observed]++;
    }
    if (packages.length !== total || !auditSeverities.every(level => observed[level] === counts[level])) return auditUnavailable();

    if (total === 0) {
      // A failing subprocess is never proof that there are no vulnerabilities.
      return exitCode === 0 ? {
        name: "npm audit", status: "pass", severity: "info", message: "No vulnerabilities found",
      } : auditUnavailable();
    }

    const hasHighOrCritical = counts.high > 0 || counts.critical > 0;
    // Keep actionable names and severities, not arbitrary registry error text or URLs.
    const affected = packages.slice(0, 10).map(([name, entry]) => {
      const safeName = name.length <= 214 && /^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(name) ? name : "[package name omitted]";
      return safeName + " (" + entry.severity + ")";
    });
    return {
      name: "npm audit",
      status: hasHighOrCritical ? "fail" : "warn",
      severity: hasHighOrCritical ? "critical" : "warning",
      message: "Found " + total + " vulnerabilities: " + auditSeverities.filter(level => counts[level] > 0).map(level => counts[level] + " " + level).join(", "),
      details: { vulnerabilities: { ...observed, total }, affected, total: packages.length },
      suggestions: [
        "Review npm audit in a trusted environment and apply compatible fixes",
        ...(packages.length > 10 ? ["Showing 10 of " + packages.length + " affected packages"] : []),
        ...(hasHighOrCritical ? ["High/critical vulnerabilities require immediate attention"] : []),
      ],
    };
  } catch {
    return auditUnavailable();
  }
};

const checkNpmAudit = async (_config: SecurityConfig): Promise<CheckResult> => {
  try {
    const result = await spawnCommand("npm", ["audit", "--json"], {
      timeout: 30000,
      maxBuffer: 10 * 1024 * 1024,
    });
    return interpretNpmAudit(result.stdout, result.code);
  } catch {
    // Do not expose stdout/stderr, registry errors, paths or credentials.
    return auditUnavailable();
  }
};

/**
 * FIX #3: Check for common secrets patterns with SAFE regex patterns
 * FIXED: ReDoS vulnerability by limiting length and using safer patterns
 */
const checkSecrets = async (config: SecurityConfig): Promise<CheckResult> => {
  if (config.checkSecrets === false) {
    return {
      name: "secrets scan",
      status: "skip",
      severity: "info",
      message: "Secrets scanning disabled",
    };
  }

  // FIX #3: Safe regex patterns with length limits to prevent ReDoS
  const loadPatterns = (): Array<{ name: string; pattern: RegExp }> => {
    const cfgPath = path.join(getProjectRoot(), "config", "patterns.json");
    if (fs.existsSync(cfgPath)) {
      try {
        const raw = fs.readFileSync(cfgPath, "utf-8");
        const list = safeParseJSON(raw, "patterns.json") as Array<{
          name: string;
          pattern: string;
          flags?: string;
        }>;
        return list.map((p) => ({ name: p.name, pattern: new RegExp(p.pattern, p.flags || "i") }));
      } catch {
        // fallthrough to defaults
      }
    }

    // SAFE patterns with length limits to prevent ReDoS
    const defaults: Array<{ name: string; pattern: RegExp }> = [
      { name: "AWS Access Key", pattern: /AKIA[0-9A-Z]{16}/i },
      { name: "AWS Secret Key", pattern: /aws_secret_access_key\s*[=:]\s*['"]?[A-Za-z0-9/+=]{40}['"]?/i },
      { name: "Stripe Live Key", pattern: /sk_live_[0-9a-zA-Z]{24,99}/i },
      { name: "Google API Key", pattern: /AIza[0-9A-Za-z\-_]{35}/i },
      { name: "GitHub PAT", pattern: /ghp_[0-9a-zA-Z]{36}/i },
      { name: "GitHub PAT (alt)", pattern: /github_pat_[0-9a-zA-Z]{22}_[0-9a-zA-Z]{59}/i },
      // FIXED: Limited length to prevent ReDoS
      { name: "Bearer Token", pattern: /Bearer\s+[A-Za-z0-9\-._~+/]{10,500}/i },
      { name: "JWT Token", pattern: /eyJ[A-Za-z0-9_-]{10,500}\.[A-Za-z0-9_-]{10,500}\.[A-Za-z0-9_-]{10,500}/i },
    ];

    return defaults;
  };

  const patterns = loadPatterns();

  const foundSecrets: Array<{ file: string; type: string; line: number; snippet: string; isDefinition: boolean }> = [];
  const projectRoot = getProjectRoot();

  if (!fs.existsSync(projectRoot)) {
    return {
      name: "secrets scan",
      status: "skip",
      severity: "info",
      message: "Project root could not be resolved",
    };
  }

  try {
    // Scan the whole project (not just a `src/` folder — many real-world
    // projects use app/, lib/, a flat root, or monorepo packages/*).
    // Path traversal, symlink-following and depth protections live in
    // walkProjectFiles itself.
    walkProjectFiles(projectRoot, {
      extensions: SOURCE_FILE_EXTENSIONS,
      onFile: (filePath) => scanFile(filePath, patterns, foundSecrets),
    });

    if (foundSecrets.length > 0) {
      const defs = foundSecrets.filter((s) => s.isDefinition);
      const reals = foundSecrets.filter((s) => !s.isDefinition);

      if (reals.length > 0) {
        return {
          name: "secrets scan",
          status: "fail",
          severity: "critical",
          message: `Found potential secrets in ${reals.length} locations (plus ${defs.length} possible pattern definitions)`,
          details: {
            matches: reals.slice(0, 10), // Limit output
            possibleDefinitions: defs.slice(0, 5),
            totalMatches: reals.length,
            totalDefinitions: defs.length,
          },
          suggestions: ["Remove hardcoded secrets", "Use environment variables", "Add files to .gitignore"],
        };
      }

      // Only pattern definitions found
      return {
        name: "secrets scan",
        status: "warn",
        severity: "warning",
        message: `Only pattern/regex definitions found (${defs.length} matches) — possible false positives`,
        details: {
          possibleDefinitions: defs.slice(0, 5),
          total: defs.length,
        },
        suggestions: [
          "Move pattern/regex definitions to a separate config file (e.g. config/patterns.json)",
          "Or annotate pattern definition lines with a comment like // security-reporter:ignore",
        ],
      };
    }

    return {
      name: "secrets scan",
      status: "pass",
      severity: "info",
      message: "No hardcoded secrets found",
      details: {
        filesScanned: countProjectFiles(projectRoot, SOURCE_FILE_EXTENSIONS),
        patternsChecked: patterns.length,
      },
    };
  } catch (error: any) {
    return {
      name: "secrets scan",
      status: "fail",
      severity: "error",
      message: "Could not scan for secrets",
      details: error.message,
    };
  }
};

/**
 * Helper: Scan individual file for secrets with size limit
 * FIX #15: Prevent memory issues by limiting file size
 */
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB

const scanFile = (
  filePath: string,
  patterns: Array<{ name: string; pattern: RegExp }>,
  foundSecrets: Array<{ file: string; type: string; line: number; snippet: string; isDefinition: boolean }>,
) => {
  try {
    const stats = fs.statSync(filePath);

    // FIX: Skip files that are too large
    if (stats.size > MAX_FILE_SIZE) {
      console.warn(`[Security] Skipping large file: ${filePath} (${stats.size} bytes)`);
      return;
    }

    const content = fs.readFileSync(filePath, "utf-8");
    const lines = content.split(/\r?\n/);

    patterns.forEach(({ name, pattern }) => {
      lines.forEach((line, index) => {
        // Reset regex lastIndex to prevent issues with global flag
        pattern.lastIndex = 0;

        if (pattern.test(line)) {
          const trimmed = line.trim();
          if (
            !trimmed.startsWith("//") &&
            !trimmed.startsWith("#") &&
            !trimmed.startsWith("*") &&
            !trimmed.includes("example") &&
            !trimmed.includes("placeholder") &&
            !trimmed.includes("TODO") &&
            !trimmed.includes("FIXME")
          ) {
            // Detect if this line looks like a pattern/regex definition to avoid false positives
            const isDefinition =
              /pattern\s*[:=]|new RegExp\(|const\s+patterns\b|let\s+patterns\b|var\s+patterns\b|\/.*\//.test(trimmed);

            foundSecrets.push({
              file: filePath.replace(getProjectRoot(), ""),
              type: name,
              line: index + 1,
              snippet: line.trim().slice(0, 200),
              isDefinition,
            });
          }
        }
      });
    });
  } catch (err) {
    // Skip files that can't be read
  }
};

/**
 * Check .env file configuration
 * Enhanced with better .gitignore detection
 */
const checkEnvFiles = async (projectType: ProjectType): Promise<CheckResult> => {
  const root = getProjectRoot();

  const hasEnv = fs.existsSync(path.join(root, ".env"));
  const hasEnvExample = fs.existsSync(path.join(root, ".env.example"));
  const hasGitignore = fs.existsSync(path.join(root, ".gitignore"));

  const issues: string[] = [];
  const warnings: string[] = [];

  if (hasEnv && hasGitignore) {
    const gitignore = fs.readFileSync(path.join(root, ".gitignore"), "utf-8");

    // Check multiple patterns for .env
    const patterns = [
      ".env", // Exact match
      "/.env", // With slash
      ".env\n", // On its own line
      ".env\r\n", // Windows line ending
      "\n.env", // After newline
      "\r\n.env", // After Windows newline
    ];

    const hasEnvPattern = patterns.some((pattern) => gitignore.includes(pattern));

    // Also check if there's a pattern like .env* or *.env
    const hasEnvWildcard = /\.env\*|\.env\b/.test(gitignore);

    if (!hasEnvPattern && !hasEnvWildcard) {
      issues.push(".env file not in .gitignore");
    }
  }

  if (hasEnv && !hasEnvExample) {
    warnings.push("Missing .env.example file for documentation");
  }

  if (!hasEnv && !hasGitignore) {
    // No .env and no .gitignore - probably a fresh project
    return {
      name: "env files",
      status: "pass",
      severity: "info",
      message: "No .env files found (project may not need them)",
    };
  }

  if (issues.length > 0) {
    return {
      name: "env files",
      status: "fail",
      severity: "critical",
      message: "Environment file security issues detected",
      details: { issues, hasEnv, hasGitignore, warnings },
      suggestions: ["Add .env to .gitignore to prevent committing secrets", "Run: echo '.env' >> .gitignore"],
    };
  }

  if (warnings.length > 0) {
    return {
      name: "env files",
      status: "warn",
      severity: "warning",
      message: "Environment file improvements recommended",
      details: { warnings, hasEnv, hasEnvExample },
      suggestions: warnings.map((w) => `Fix: ${w}`),
    };
  }

  return {
    name: "env files",
    status: "pass",
    severity: "info",
    message: "Environment files properly configured",
    details: { hasEnv, hasEnvExample, hasGitignore },
  };
};

/**
 * Enhanced License Compliance Checker
 */
const checkLicenses = async (config: SecurityConfig): Promise<CheckResult> => {
  if (!config.allowedLicenses || config.allowedLicenses.length === 0) {
    return {
      name: "licenses",
      status: "skip",
      severity: "info",
      message: "Not configured",
      suggestions: ['Add "allowedLicenses": ["MIT", "Apache-2.0", "BSD-3-Clause"] to .securityrc.json'],
    };
  }

  try {
    const issues: string[] = [];
    const warnings: string[] = [];

    // 1. Check package.json license
    let pkgLicense: string | undefined;
    try {
      const pkgContent = fs.readFileSync(path.join(getProjectRoot(), "package.json"), "utf-8");
      const pkg = safeParseJSON(pkgContent, "package.json");
      pkgLicense = pkg.license;
    } catch {
      issues.push("Could not read package.json");
    }

    // 2. Check LICENSE file (common variations)
    const licenseFiles = ["LICENSE", "LICENSE.md", "LICENSE.txt", "LICENCE", "LICENCE.md"];
    let licenseFile: string | undefined;
    let licenseFileContent: string | undefined;

    for (const filename of licenseFiles) {
      const filepath = path.join(getProjectRoot(), filename);
      if (fs.existsSync(filepath)) {
        licenseFile = filename;
        licenseFileContent = fs.readFileSync(filepath, "utf-8");
        break;
      }
    }

    // Detect license type from LICENSE file content
    let detectedLicense: string | undefined;
    if (licenseFileContent) {
      if (licenseFileContent.includes("MIT License")) {
        detectedLicense = "MIT";
      } else if (licenseFileContent.includes("Apache License")) {
        detectedLicense = "Apache-2.0";
      } else if (licenseFileContent.includes("BSD 3-Clause")) {
        detectedLicense = "BSD-3-Clause";
      } else if (licenseFileContent.includes("ISC License")) {
        detectedLicense = "ISC";
      } else if (licenseFileContent.includes("GNU General Public License")) {
        if (licenseFileContent.includes("version 3")) {
          detectedLicense = "GPL-3.0";
        } else if (licenseFileContent.includes("version 2")) {
          detectedLicense = "GPL-2.0";
        }
      }
    }

    // 3. Validate and compare
    if (!pkgLicense && !licenseFile) {
      return {
        name: "licenses",
        status: "fail",
        severity: "error",
        message: "⚠️ No license found in package.json or LICENSE file",
        suggestions: [
          "Add license field to package.json",
          "Create a LICENSE file",
          "Choose from: MIT, Apache-2.0, BSD-3-Clause, ISC",
          "See: https://choosealicense.com/",
        ],
      };
    }

    if (!pkgLicense) {
      warnings.push("Missing license field in package.json");
    }

    if (!licenseFile) {
      warnings.push("Missing LICENSE file in repository");
    }

    // 4. Check if they differ
    if (pkgLicense && detectedLicense && pkgLicense !== detectedLicense) {
      issues.push(
        `License mismatch: package.json says "${pkgLicense}" but ${licenseFile} appears to be "${detectedLicense}"`,
      );
    }

    // 5. Check against allowed list
    const licensesToCheck = [pkgLicense, detectedLicense].filter(Boolean) as string[];
    const disallowedLicenses = licensesToCheck.filter((lic) => !config.allowedLicenses!.includes(lic));

    if (disallowedLicenses.length > 0) {
      return {
        name: "licenses",
        status: "fail",
        severity: "critical",
        message: `🚨 Disallowed license(s) found: ${disallowedLicenses.join(", ")}`,
        details: {
          packageJson: pkgLicense,
          licenseFile: detectedLicense,
          allowed: config.allowedLicenses,
          disallowed: disallowedLicenses,
        },
        suggestions: [
          `Change to an allowed license: ${config.allowedLicenses!.join(", ")}`,
          "Update both package.json and LICENSE file",
          "Consult legal team if needed",
        ],
      };
    }

    // 6. Report results
    if (issues.length > 0) {
      return {
        name: "licenses",
        status: "fail",
        severity: "error",
        message: "License compliance issues detected",
        details: {
          issues,
          warnings,
          packageJson: pkgLicense,
          licenseFile: detectedLicense,
        },
        suggestions: [
          "Ensure package.json and LICENSE file match",
          "Use the same license identifier in both",
          "Regenerate LICENSE file if needed",
        ],
      };
    }

    if (warnings.length > 0) {
      return {
        name: "licenses",
        status: "warn",
        severity: "warning",
        message: "License configuration could be improved",
        details: {
          warnings,
          packageJson: pkgLicense,
          licenseFile: licenseFile ? `${licenseFile} (${detectedLicense})` : undefined,
        },
        suggestions: warnings.map((w) => `Fix: ${w}`),
      };
    }

    return {
      name: "licenses",
      status: "pass",
      severity: "info",
      message: `✅ License: ${pkgLicense || detectedLicense} (allowed)`,
      details: {
        packageJson: pkgLicense,
        licenseFile: licenseFile ? `${licenseFile} (${detectedLicense})` : undefined,
        allowed: config.allowedLicenses,
      },
    };
  } catch (error: any) {
    return {
      name: "licenses",
      status: "fail",
      severity: "error",
      message: "Could not check licenses",
      details: error.message,
    };
  }
};

// --- Additional optional checks ---

const checkPublishDryRun = async (config: SecurityConfig): Promise<CheckResult> => {
  if (!config.publishDryRun) {
    return {
      name: "publish dry-run",
      status: "skip",
      severity: "info",
      message: "Not configured",
    };
  }

  try {
    const result = await spawnCommand("npm", ["pack", "--dry-run"], {
      timeout: 30000,
      maxBuffer: 10 * 1024 * 1024,
    });

    return {
      name: "publish dry-run",
      status: "pass",
      severity: "info",
      message: "npm pack --dry-run completed",
      details: result.stdout.slice(0, 8000),
      suggestions: ["Review pack output before publishing"],
    };
  } catch (error: any) {
    return {
      name: "publish dry-run",
      status: "warn",
      severity: "warning",
      message: "Publish dry-run failed or returned warnings",
      details: error.stdout || error.message,
      suggestions: ["Run 'npm pack --dry-run' locally to inspect package contents"],
    };
  }
};

const checkSbomGeneration = async (config: SecurityConfig): Promise<CheckResult> => {
  if (!config.generateSbom) {
    return {
      name: "sbom",
      status: "skip",
      severity: "info",
      message: "Not configured",
    };
  }

  try {
    const reportsDir = path.join(getProjectRoot(), "reports");

    // FIX #7: Atomic directory creation without race condition
    try {
      fs.mkdirSync(reportsDir, { recursive: true });
    } catch (err: any) {
      if (err.code !== "EEXIST") {
        throw err;
      }
    }

    const result = await spawnCommand("npm", ["ls", "--all", "--json"], {
      timeout: 30000,
      maxBuffer: 10 * 1024 * 1024,
    });

    const sbomPath = path.join(reportsDir, "sbom-npm-ls.json");
    fs.writeFileSync(sbomPath, result.stdout, "utf-8");

    return {
      name: "sbom",
      status: "pass",
      severity: "info",
      message: "Basic SBOM generated via 'npm ls'",
      details: { path: sbomPath },
      suggestions: ["Consider generating CycloneDX SBOM for standards compliance"],
    };
  } catch (error: any) {
    return {
      name: "sbom",
      status: "warn",
      severity: "warning",
      message: "Could not generate SBOM via 'npm ls'",
      details: error.stdout || error.message,
      suggestions: ["Install CycloneDX tooling or run 'npm ls --all --json' manually"],
    };
  }
};

/**
 * FIX #5: Use native fetch API with proper error handling
 * FIXED: HTTPS without certificate validation
 */
const checkTyposquatting = async (config: SecurityConfig): Promise<CheckResult> => {
  if (!config.checkRegistry) {
    return {
      name: "typosquatting",
      status: "skip",
      severity: "info",
      message: "Not configured",
    };
  }

  try {
    const pkgPath = path.join(getProjectRoot(), "package.json");
    if (!fs.existsSync(pkgPath)) {
      return {
        name: "typosquatting",
        status: "skip",
        severity: "info",
        message: "No package.json found",
      };
    }

    const pkgContent = fs.readFileSync(pkgPath, "utf-8");
    const pkg = safeParseJSON(pkgContent, "package.json");
    const name = pkg.name;

    if (!name) {
      return {
        name: "typosquatting",
        status: "warn",
        severity: "warning",
        message: "Package name missing in package.json",
      };
    }

    const regUrl = `https://registry.npmjs.org/${encodeURIComponent(name)}`;

    // FIX: Use fetch with proper timeout and headers
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    try {
      const response = await fetch(regUrl, {
        signal: controller.signal,
        headers: {
          "User-Agent": "security-reporter/1.0.0",
        },
      });

      clearTimeout(timeout);

      if (!response.ok) {
        throw new Error(`Registry returned ${response.status}`);
      }

      // Type-safe registry response
      interface NpmRegistryResponse {
        "dist-tags"?: {
          latest?: string;
        };
        maintainers?: Array<{ name: string; email: string }>;
        [key: string]: unknown;
      }

      const info = (await response.json()) as NpmRegistryResponse;
      const latest = info["dist-tags"]?.latest;
      const maintainers = info.maintainers || [];

      return {
        name: "typosquatting",
        status: "pass",
        severity: "info",
        message: `Registry lookup for ${name} succeeded`,
        details: { latest, maintainersCount: maintainers.length },
        suggestions: ["Verify maintainer list and download counts manually if package is new"],
      };
    } finally {
      clearTimeout(timeout);
    }
  } catch (error: any) {
    return {
      name: "typosquatting",
      status: "warn",
      severity: "warning",
      message: "Could not query npm registry",
      details: error.message,
      suggestions: ["Run registry checks locally or enable network access"],
    };
  }
};

