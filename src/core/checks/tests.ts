import { TestConfig, CheckResult } from "../../interfaces/Types";
import * as path from "path";
import { getProjectRoot } from "../utils/project-root";
import { readProjectManifest } from "../utils/report-project";
import { walkProjectFiles } from "../utils/fs-scanner";

/** Configuration evidence only. Never execute build/test scripts. */
export const runTestChecks = async (config: TestConfig): Promise<CheckResult[]> => {
  const root = getProjectRoot();
  const manifest = readProjectManifest();
  const scripts = manifest?.scripts;
  const entries = scripts && typeof scripts === "object" && !Array.isArray(scripts)
    ? scripts as Record<string, unknown> : {};
  const hasScript = (key: string) => typeof entries[key] === "string" && (entries[key] as string).trim().length > 0;
  const build: CheckResult = {
    name: "build configuration",
    status: !manifest || !hasScript("build") ? "warn" : "pass",
    severity: !manifest || !hasScript("build") ? "warning" : "info",
    message: !manifest ? "Could not read package manifest" : hasScript("build") ? "Build script configured; not executed" : "No build script declared; review if compilation is required",
    suggestions: hasScript("build") ? [] : ["Check whether the project needs a build step."],
  };
  if (config.run === false) return [{name:"tests",status:"skip",severity:"info",message:"Test configuration check disabled"},build];
  if (!manifest) return [{name:"tests",status:"warn",severity:"warning",message:"Could not read package manifest; test configuration unknown"},build];
  const testFiles: string[] = [];
  let count = 0;
  const coverage = walkProjectFiles(root, {
    extensions: /\.(?:test|spec)\.(?:tsx?|jsx?|[cm]js|[cm]ts)$/i,
    onFile: file => {
      count++;
      if (testFiles.length < 10) testFiles.push(path.relative(root,file).replace(/\\/g,"/").replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,"?"));
    },
  });
  const incomplete = coverage.inaccessibleEntries > 0 || coverage.depthLimitedDirectories > 0 || coverage.oversizedFiles > 0;
  const configured = hasScript("test") && count > 0;
  const status = configured && !incomplete ? "pass" : "warn";
  const check: CheckResult = {
    name:"tests",
    status,
    severity:status === "pass" ? "info" : "warning",
    message: configured ? count + " test file(s) and test script found; tests not executed" + (incomplete ? "; file scan incomplete" : "")
      : !hasScript("test") ? "No test script declared; test execution not assessed" : "Test script declared but no matching test files found; test execution not assessed",
    details:{testFiles,matchedFiles:count,...coverage},
    suggestions:status === "pass" ? [] : ["Review test configuration and run the test suite separately in a trusted environment."],
    verification:"Run the actual tests in a trusted CI environment and review results; this static check does not verify passing tests or coverage.",
  };
  return [check,build];
};
