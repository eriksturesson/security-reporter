import { GuardianConfig, ValidationReport, CheckResult, CheckStatus } from "../interfaces/Types";
import { runSecurityChecks } from "./checks/security";
import { runQualityChecks } from "./checks/quality";
import { runDockerChecks } from "./checks/docker";
import { runTestChecks } from "./checks/tests";
import { readProjectManifest, projectIdentity } from "./utils/report-project";

/**
 * Main validation runner - coordinates all checks
 */
export const runValidation = async (config: GuardianConfig = {}): Promise<ValidationReport> => {
  const startTime = Date.now();
  const manifest = readProjectManifest();
  const projectType = config.projectType || detectProjectType(manifest);

  console.log(`🛡️  Running validation for ${projectType} project...\n`);

  // Disabled groups must not invoke their scanner or external commands.
  const skipped = (name: string): Promise<CheckResult[]> => Promise.resolve([{
    name, status: "skip", severity: "info", message: "Check group disabled by configuration",
  }]);

  // Run enabled checks in parallel
  const [securityResults, qualityResults, dockerResults, testResults] = await Promise.all([
    config.security?.enabled === false ? skipped("security") : runSecurityChecks(config.security || {}, projectType),
    config.quality?.enabled === false ? skipped("quality") : runQualityChecks(config.quality || {}),
    config.docker?.enabled === false ? skipped("docker") : runDockerChecks(config.docker || {}),
    config.tests?.enabled === false ? skipped("tests") : runTestChecks(config.tests || {}),
  ]);

  // Combine all results
  const groups = [
    { name: "security" as const, checks: securityResults },
    { name: "quality" as const, checks: qualityResults },
    { name: "docker" as const, checks: dockerResults },
    { name: "tests" as const, checks: testResults },
  ];
  const allChecks = groups.flatMap(group => group.checks);

  // Calculate summary
  const summary = calculateSummary(allChecks);
  const overallStatus = determineOverallStatus(allChecks);

  const report: ValidationReport = {
    timestamp: new Date(),
    projectType,
    project: projectIdentity(manifest),
    groups: groups.map(group => ({ name: group.name, ...calculateSummary(group.checks) })),
    overallStatus,
    summary,
    checks: allChecks,
    executionTime: Date.now() - startTime,
  };

  return report;
};

/**
 * Detect project type based on dependencies
 */
const detectProjectType = (pkg: Record<string, unknown> | undefined): "frontend" | "backend" | "fullstack" => {
  try {
    const names = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value) : [];
    const deps = [...names(pkg?.dependencies), ...names(pkg?.devDependencies)];

    const hasFrontend = ["react", "vue", "angular", "svelte", "next"].some((lib) =>
      deps.some((dep) => dep.includes(lib)),
    );

    const hasBackend = ["express", "fastify", "koa", "@nestjs/core", "firebase-functions"].some((lib) =>
      deps.includes(lib),
    );

    if (hasFrontend && hasBackend) return "fullstack";
    if (hasFrontend) return "frontend";
    return "backend";
  } catch {
    return "backend"; // default
  }
};

/**
 * Calculate summary statistics
 */
const calculateSummary = (checks: CheckResult[]) => {
  return {
    total: checks.length,
    passed: checks.filter((c) => c.status === "pass").length,
    warnings: checks.filter((c) => c.status === "warn").length,
    failed: checks.filter((c) => c.status === "fail").length,
    skipped: checks.filter((c) => c.status === "skip").length,
  };
};

/**
 * Determine overall status based on all checks
 */
const determineOverallStatus = (checks: CheckResult[]): CheckStatus => {
  if (checks.some((c) => c.status === "fail")) return "fail";
  if (checks.some((c) => c.status === "warn")) return "warn";
  if (checks.every((c) => c.status === "skip")) return "skip";
  return "pass";
};
