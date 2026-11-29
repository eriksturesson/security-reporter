export type Severity = "info" | "warning" | "error" | "critical";
export type ProjectType = "frontend" | "backend" | "fullstack";
export type CheckStatus = "pass" | "warn" | "fail" | "skip";

export interface GuardianConfig {
  projectType?: ProjectType;
  security?: SecurityConfig;
  quality?: QualityConfig;
  docker?: DockerConfig;
  tests?: TestConfig;
  reporting?: ReportingConfig;
}

export interface SecurityConfig {
  /** Set false to skip the entire check group. Defaults to enabled. */
  enabled?: boolean;
  auditLevel?: "info" | "low" | "moderate" | "high" | "critical";
  checkSecrets?: boolean;
  allowedLicenses?: string[];
  ignoreVulnerabilities?: string[];
  publishDryRun?: boolean;
  generateSbom?: boolean;
  checkRegistry?: boolean;
}

export interface QualityConfig {
  /** Set false to skip the entire check group. Defaults to enabled. */
  enabled?: boolean;
  checkUnused?: boolean;
  checkDuplicates?: boolean;
  checkOutdated?: boolean;
  maxDependencyAge?: string;
  allowUnused?: string[];
}

export interface DockerConfig {
  /** Set false to skip the entire check group. Defaults to enabled. */
  enabled?: boolean;
  checkEnvInBuild?: boolean;
  requiredEnvVars?: string[];
}

export interface TestConfig {
  /** Set false to skip the entire check group. Defaults to enabled. */
  enabled?: boolean;
  run?: boolean;
  coverageThreshold?: number;
}

export interface ReportingConfig {
  format?: "terminal" | "json" | "markdown";
  outputFile?: string;
  verbose?: boolean;
}

export interface CheckResult {
  name: string;
  status: CheckStatus;
  severity: Severity;
  message: string;
  details?: any;
  suggestions?: string[];
  /** Optional contextual guidance for evidence-based findings. */
  category?: "hardening";
  evidence?: string;
  impact?: string;
  verification?: string;
}

export interface ReportProject {
  /** Declared package identity, not a verified deployment identifier. */
  name: string;
  version?: string;
}

export interface ReportGroupSummary {
  name: "security" | "quality" | "docker" | "tests";
  total: number;
  passed: number;
  warnings: number;
  failed: number;
  skipped: number;
}

export interface ValidationReport {
  project?: ReportProject;
  groups?: ReportGroupSummary[];
  timestamp: Date;
  projectType: ProjectType;
  overallStatus: CheckStatus;
  summary: {
    total: number;
    passed: number;
    warnings: number;
    failed: number;
    skipped: number;
  };
  checks: CheckResult[];
  executionTime: number;
}
