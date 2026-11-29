import * as fs from "fs";
import * as path from "path";
import { ReportProject } from "../../interfaces/Types";
import { getProjectRoot } from "./project-root";

const MAX_BYTES = 1024 * 1024;
export const readProjectManifest = (): Record<string, unknown> | undefined => {
  try {
    const file = path.join(getProjectRoot(), "package.json");
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_BYTES) return;
    const raw = fs.readFileSync(file);
    if (raw.length > MAX_BYTES) return;
    const data: unknown = JSON.parse(raw.toString("utf8"));
    if (data && typeof data === "object" && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch { /* identity unavailable, never echo manifest contents */ }
};

export const projectIdentity = (manifest: Record<string, unknown> | undefined): ReportProject | undefined => {
  const name = manifest?.name;
  const version = manifest?.version;
  // Restrict to ordinary npm package identifiers and semver-like versions.
  // No paths, control characters, free-form descriptions or credentials.
  if (typeof name !== "string" || name.length > 214 || !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(name)) return;
  const validVersion = typeof version === "string" && version.length <= 100 && /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?(?:\+[a-z0-9.-]+)?$/i.test(version);
  return validVersion ? { name, version: version as string } : { name };
};
