import * as fs from "fs";
import * as path from "path";
import YAML from "yaml";
import { CheckResult } from "../../interfaces/Types";

const MAX_BYTES = 256 * 1024;
const MAX_WORKFLOWS = 50;
type Mapping = Record<string, unknown>;
const mapping = (v: unknown): v is Mapping => typeof v === "object" && v !== null && !Array.isArray(v);
const has = (v: Mapping, key: string): boolean => Object.prototype.hasOwnProperty.call(v, key);

function safeDocument(file: string): Mapping | undefined {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_BYTES) return;
    const raw = fs.readFileSync(file);
    if (raw.length > MAX_BYTES) return;
    // No YAML directives, aliases, merge keys, or custom tags are resolved.
    const text = raw.toString("utf8");
    if (/^%/m.test(text)) return;
    const doc = YAML.parseDocument(text, { schema: "core", version: "1.2", merge: false, maxAliasCount: 0, customTags: [] });
    if (doc.errors.length || doc.warnings.length) return;
    const value: unknown = doc.toJSON();
    return mapping(value) ? value : undefined;
  } catch { return undefined; }
}

const safeId = (id: string) => /^[a-zA-Z0-9_.-]{1,80}$/.test(id) ? id : "[identifier omitted]";
type Evidence = { file: string; setting: string };
function result(name: string, findings: Evidence[], total: number, inspected: number, incomplete: number, impact: string, action: string, verification: string): CheckResult {
  return {
    name, category: "hardening",
    status: total ? "warn" : inspected && !incomplete ? "pass" : "skip",
    severity: total ? "warning" : "info",
    message: total
      ? total + " explicit broad setting(s) to review" + (incomplete ? "; scan also incomplete" : "")
      : inspected && !incomplete ? "No targeted explicit broad settings found in inspected files; effective runtime settings not verified"
      : "Not fully assessed; no conclusion about omitted or unsupported configuration",
    evidence: findings.length ? findings[0].file + " — " + findings[0].setting : "Static local configuration only",
    impact, suggestions: [action], verification,
    details: { findings, totalFindings: total, inspected, incomplete },
  };
}

export function checkWorkflowPermissions(root: string): CheckResult {
  const findings: Evidence[] = [];
  let total = 0, inspected = 0, incomplete = 0;
  const add = (file: string, setting: string) => { total++; if (findings.length < 10) findings.push({file, setting}); };
  const directory = path.join(root, ".github", "workflows");
  try {
    if (fs.existsSync(path.join(root, ".github"))) {
      if (!fs.lstatSync(path.join(root, ".github")).isDirectory()) throw new Error("unsupported");
      if (fs.existsSync(directory)) {
        if (!fs.lstatSync(directory).isDirectory()) throw new Error("unsupported");
        const entries = fs.readdirSync(directory).filter(n => /\.ya?ml$/i.test(n)).sort();
        incomplete += Math.max(0, entries.length - MAX_WORKFLOWS);
        for (const entry of entries.slice(0, MAX_WORKFLOWS)) {
          if (!/^[a-zA-Z0-9._-]{1,128}\.ya?ml$/i.test(entry)) { incomplete++; continue; }
          const doc = safeDocument(path.join(directory, entry));
          if (!doc || !mapping(doc.jobs) || has(doc, "<<")) { incomplete++; continue; }
          inspected++;
          const file = ".github/workflows/" + entry;
          if (doc.permissions === "write-all") add(file, "workflow permissions: write-all");
          // Missing workflow permissions means the repository default is unknown.
          if (!has(doc, "permissions") || has(doc, "permissions") && typeof doc.permissions !== "string" && !mapping(doc.permissions)) incomplete++;
          for (const [id, job] of Object.entries(doc.jobs)) {
            if (!mapping(job) || has(job, "<<")) { incomplete++; continue; }
            if (job.permissions === "write-all") add(file, "job " + safeId(id) + " permissions: write-all");
          }
        }
      }
    }
  } catch { incomplete++; }
  return result("CI token permissions", findings, total, inspected, incomplete,
    "Broad write access increases the possible impact of compromised workflow code or dependencies.",
    "Replace write-all with the minimum permissions required by each workflow or job.",
    "Review effective GITHUB_TOKEN permissions, repository defaults and reusable workflows; run the affected jobs after narrowing access.");
}

const COMPOSE_NAMES = ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml", "compose.override.yaml", "compose.override.yml", "docker-compose.override.yaml", "docker-compose.override.yml"];
export function checkComposeHardening(root: string): CheckResult | undefined {
  const findings: Evidence[] = [];
  let total = 0, inspected = 0, incomplete = 0, present = 0;
  const add = (file: string, setting: string) => { total++; if (findings.length < 10) findings.push({file, setting}); };
  for (const file of COMPOSE_NAMES) {
    const location = path.join(root, file);
    try { fs.lstatSync(location); } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") { incomplete++; present++; }
      continue;
    }
    present++;
    const doc = safeDocument(location);
    if (!doc || !mapping(doc.services) || has(doc, "<<")) { incomplete++; continue; }
    inspected++;
    if (has(doc, "include")) incomplete++;
    for (const [id, service] of Object.entries(doc.services)) {
      if (!mapping(service) || has(service, "<<")) { incomplete++; continue; }
      if (has(service, "extends")) incomplete++;
      if (service.privileged === true) add(file, "service " + safeId(id) + " privileged: true");
      if (service.network_mode === "host") add(file, "service " + safeId(id) + " network_mode: host");
      if (service.pid === "host") add(file, "service " + safeId(id) + " pid: host");
      if (typeof service.privileged === "string" || typeof service.network_mode === "string" && service.network_mode.includes("$") || typeof service.pid === "string" && service.pid.includes("$")) incomplete++;
      if (Array.isArray(service.ports)) {
        for (const port of service.ports) {
          if (typeof port === "string" && /^(?:0\.0\.0\.0|\[::\]):\d+(?:-\d+)?:\d+(?:-\d+)?(?:\/(?:tcp|udp))?$/.test(port)
              || mapping(port) && (port.host_ip === "0.0.0.0" || port.host_ip === "::")) {
            add(file, "service " + safeId(id) + " port explicitly bound to all interfaces");
          } else if (typeof port === "string" && port.includes("$") || mapping(port) && typeof port.host_ip === "string" && port.host_ip.includes("$")) incomplete++;
        }
      } else if (has(service, "ports")) incomplete++;
    }
  }
  if (!present) return;
  return result("Compose runtime isolation", findings, total, inspected, incomplete,
    "Privileged containers, host namespaces and broad host bindings can increase the impact of compromise or widen access to services.",
    "Review whether each declared setting is necessary; use narrower capabilities, isolated namespaces or more specific bind addresses where feasible.",
    "Verify the effective Compose configuration, deployment overrides, host bindings and firewall rules. Static settings do not establish internet reachability.");
}
