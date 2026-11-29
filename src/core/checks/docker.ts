import { DockerConfig, CheckResult } from "../../interfaces/Types";
import * as fs from "fs";
import * as path from "path";
import { getProjectRoot } from "../utils/project-root";
import { checkComposeHardening } from "./declarative-hardening";

const DOCKERFILE_CANDIDATES = ["Dockerfile", "dockerfile", "Dockerfile.dev", "Dockerfile.prod"];

/**
 * Run all Docker-related checks. A project without a Dockerfile is not an
 * error — Docker checks simply don't apply, so the whole group is skipped.
 */
export const runDockerChecks = async (config: DockerConfig): Promise<CheckResult[]> => {
  const root = getProjectRoot();
  const compose = checkComposeHardening(root);
  const dockerfilePath = DOCKERFILE_CANDIDATES.map((name) => path.join(root, name)).find((p) => fs.existsSync(p));

  if (!dockerfilePath) {
    if (compose) return [compose];
    return [
      {
        name: "docker",
        status: "skip",
        severity: "info",
        message: "No Dockerfile found at project root — Docker checks skipped",
      },
    ];
  }

  const dockerfileContent = fs.readFileSync(dockerfilePath, "utf-8");

  const checks = [
    checkDockerfileEnvVars(config, dockerfileContent, dockerfilePath),
    checkDockerignore(root, dockerfileContent),
    checkDockerBuildArgs(dockerfileContent),
    checkDockerRuntimeUser(dockerfileContent, path.basename(dockerfilePath)),
  ];

  const results = await Promise.all(checks);
  return compose ? [...results, compose] : results;
};

/**
 * Look for secret-shaped values hardcoded in ENV/ARG instructions, and flag
 * missing default NODE_ENV / required env vars from config.
 */
const checkDockerfileEnvVars = async (
  config: DockerConfig,
  content: string,
  dockerfilePath: string,
): Promise<CheckResult> => {
  if (config.checkEnvInBuild === false) {
    return {
      name: "docker env vars",
      status: "skip",
      severity: "info",
      message: "Docker env vars check disabled",
    };
  }

  const lines = content.split(/\r?\n/);
  const suspicious: string[] = [];
  const secretNamePattern = /(PASSWORD|SECRET|TOKEN|API_KEY|PRIVATE_KEY|ACCESS_KEY)/i;

  lines.forEach((line, index) => {
    const trimmed = line.trim();
    const envMatch = trimmed.match(/^(?:ENV|ARG)\s+([A-Za-z0-9_]+)[\s=]+(.+)$/i);
    if (!envMatch) return;

    const [, name, rawValue] = envMatch;
    const value = rawValue.replace(/^["']|["']$/g, "").trim();

    if (secretNamePattern.test(name) && value.length > 0 && !value.startsWith("$")) {
      suspicious.push(`Line ${index + 1}: "${name}" looks like a hardcoded secret`);
    }
  });

  const requiredEnvVars = config.requiredEnvVars || [];
  const missingRequired = requiredEnvVars.filter((name) => !new RegExp(`\\b${name}\\b`).test(content));

  if (suspicious.length > 0) {
    return {
      name: "docker env vars",
      status: "fail",
      severity: "critical",
      message: `Found ${suspicious.length} potentially hardcoded secret(s) in ${path.basename(dockerfilePath)}`,
      details: { suspicious },
      suggestions: [
        "Pass secrets at runtime (docker run -e / --env-file), not baked into the image",
        "Use Docker BuildKit secret mounts (--mount=type=secret) for build-time secrets",
      ],
    };
  }

  if (missingRequired.length > 0) {
    return {
      name: "docker env vars",
      status: "warn",
      severity: "warning",
      message: `Missing expected environment variable(s): ${missingRequired.join(", ")}`,
      details: { missingRequired },
      suggestions: [`Add ENV or ARG entries for: ${missingRequired.join(", ")}`],
    };
  }

  return {
    name: "docker env vars",
    status: "pass",
    severity: "info",
    message: "No hardcoded secrets detected in Docker ENV/ARG instructions",
  };
};

/**
 * .dockerignore existence and coverage of the usual footguns.
 */
const checkDockerignore = async (root: string, dockerfileContent: string): Promise<CheckResult> => {
  const dockerignorePath = path.join(root, ".dockerignore");

  if (!fs.existsSync(dockerignorePath)) {
    return {
      name: "dockerignore",
      status: "warn",
      severity: "warning",
      message: "No .dockerignore file found",
      suggestions: ["Create .dockerignore excluding node_modules, .env, .git, and reports/"],
    };
  }

  const content = fs.readFileSync(dockerignorePath, "utf-8");
  const expected = ["node_modules", ".env", ".git"];
  const missing = expected.filter((entry) => !content.includes(entry));

  const copiesEverything = /^COPY\s+\.\s+\./m.test(dockerfileContent) || /^COPY\s+\.\s+[^\s]/m.test(dockerfileContent);

  if (missing.length > 0 && copiesEverything) {
    return {
      name: "dockerignore",
      status: "fail",
      severity: "error",
      message: `.dockerignore is missing entries that Dockerfile's "COPY . ." would otherwise include: ${missing.join(", ")}`,
      details: { missing },
      suggestions: missing.map((m) => `Add "${m}" to .dockerignore`),
    };
  }

  if (missing.length > 0) {
    return {
      name: "dockerignore",
      status: "warn",
      severity: "warning",
      message: `.dockerignore is missing recommended entries: ${missing.join(", ")}`,
      details: { missing },
      suggestions: missing.map((m) => `Add "${m}" to .dockerignore`),
    };
  }

  return {
    name: "dockerignore",
    status: "pass",
    severity: "info",
    message: ".dockerignore covers node_modules, .env, and .git",
  };
};

/**
 * ARG statements with default values that look like real credentials.
 */
const checkDockerBuildArgs = async (content: string): Promise<CheckResult> => {
  const argLines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^ARG\s+/i.test(l));

  const risky = content.split(/\r?\n/).flatMap((line, index) => {
    const match = line.trim().match(/^ARG\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\S+/i);
    return match && /(PASSWORD|SECRET|TOKEN|KEY)/i.test(match[1])
      ? [{ line: index + 1, variable: match[1] }]
      : [];
  });

  if (risky.length > 0) {
    return {
      name: "docker build args",
      status: "warn",
      severity: "warning",
      message: `Found ${risky.length} ARG instruction(s) with default values that look like credentials`,
      details: { risky },
      suggestions: [
        "Don't set default values for secret-shaped ARGs — require them to be passed explicitly",
        "Prefer BuildKit secret mounts over ARG for anything sensitive (ARG values persist in image history)",
      ],
    };
  }

  return {
    name: "docker build args",
    status: "pass",
    severity: "info",
    message: argLines.length > 0 ? `${argLines.length} ARG instruction(s) checked, no obvious secrets` : "No ARG instructions found",
  };
};


/**
 * Conservative static check of the default final stage, not live privileges.
 * Do not infer a base image's USER or resolve variable expressions.
 */
export const checkDockerRuntimeUser = (content: string, filename = "Dockerfile"): CheckResult => {
  type User = { kind: "root" | "non-root" | "unknown"; line?: number };
  let current: User | undefined;
  let alias: string | undefined;
  const stages = new Map<string, User>();
  const unknown = (): User => ({ kind: "unknown" });
  const context = {
    category: "hardening" as const,
    evidence: filename + " (default final stage; static configuration only)",
    impact: "Running as root increases the privileges available to compromised application code inside the container.",
    verification: "Inspect the deployed container user, including runtime overrides, and verify that the application starts and works with its required file permissions.",
  };
  const unresolved = (): CheckResult => ({
    name: "container runtime user", status: "skip", severity: "info",
    message: "Runtime user could not be determined from this Dockerfile",
    ...context,
    suggestions: ["Review the base image and deployment user; use a non-root account where feasible."],
  });
  // Conservative handling of constructs that can change parsing (heredocs,
  // alternate escape characters, continuations). Never interpret their bodies.
  if (/^\s*#\s*escape\s*=/im.test(content) || /<<|\\[ \t]*\r?$/m.test(content)) return unresolved();
  for (const [index, raw] of content.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (/^FROM\b/i.test(line)) {
      if (current && alias) stages.set(alias, current);
      const match = line.match(/^FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+([a-z0-9_.-]+))?\s*$/i);
      if (!match) return unresolved();
      current = stages.get(match[1].toLowerCase()) || unknown();
      alias = match[2]?.toLowerCase();
    } else if (/^USER\b/i.test(line)) {
      if (!current) return unresolved();
      const match = line.match(/^USER\s+([a-zA-Z0-9_.-]+)(?::[a-zA-Z0-9_.-]+)?\s*$/i);
      if (!match) {
        current = { kind: "unknown", line: index + 1 };
        continue;
      }
      const user = match[1];
      current = { kind: user.toLowerCase() === "root" || /^0+$/.test(user) ? "root" : /^[1-9]\d*$/.test(user) ? "non-root" : "unknown", line: index + 1 };
    }
  }
  if (!current) return unresolved();
  const evidence = current.line ? filename + ":" + current.line + " (USER; default final stage or inherited stage)" : context.evidence;
  if (current.kind === "root") return {
    ...context, evidence, name: "container runtime user", status: "warn", severity: "warning",
    message: "The default final stage explicitly selects a root user",
    suggestions: ["Use a non-root runtime account if the application does not require root; grant only required file permissions."],
  };
  if (current.kind === "non-root") return {
    ...context, evidence, name: "container runtime user", status: "pass", severity: "info",
    message: "The default final stage specifies a non-zero numeric user ID; live runtime not verified",
  };
  return { ...unresolved(), evidence };
};
