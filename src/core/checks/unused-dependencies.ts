import * as fs from "fs";
import * as path from "path";
import { parse } from "@babel/parser";
import { CheckResult, QualityConfig } from "../../interfaces/Types";
import { readProjectManifest } from "../utils/report-project";
import { getProjectRoot } from "../utils/project-root";
import { walkProjectFiles } from "../utils/fs-scanner";

const MAX_FILES = 5000;
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_FILE = 512 * 1024;
const namePattern = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;
const code = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const source = /\.(?:[cm]?[jt]s|[jt]sx|json|ya?ml|toml|css|scss|html|vue|svelte|sh)$/i;
const cliAliases: Record<string,string> = {
  tsc:"typescript", tsserver:"typescript", tsx:"tsx", eslint:"eslint",
  prettier:"prettier", vite:"vite", vitest:"vitest", jest:"jest",
  webpack:"webpack", rollup:"rollup", babel:"@babel/cli",
};

const object = (value: unknown): Record<string,unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string,unknown> : {};

function skip(message: string, details?: object): CheckResult {
  return {name:"unused dependencies",status:"skip",severity:"info",message,details,
    suggestions:["Review dynamic loading, plugins and workspace dependencies separately."]};
}

export async function checkUnusedDependencies(config: QualityConfig): Promise<CheckResult> {
  if (config.checkUnused === false) return skip("Unused dependencies check disabled");
  const manifest = readProjectManifest();
  if (!manifest) return skip("No readable package manifest");
  const root = getProjectRoot();
  // Root dependencies cannot be attributed reliably across workspace manifests.
  if (manifest.workspaces !== undefined || fs.existsSync(path.join(root,"pnpm-workspace.yaml"))) {
    return skip("Workspace dependency attribution is not assessed; scan individual packages");
  }
  const declarations = [...new Set([...Object.keys(object(manifest.dependencies)), ...Object.keys(object(manifest.devDependencies))])];
  const allow = new Set(Array.isArray(config.allowUnused) ? config.allowUnused : []);
  const names = declarations.filter(n => n.length <= 214 && namePattern.test(n) && !allow.has(n) && !n.startsWith("@types/"));
  const candidates = new Set(names);
  const referenced = new Set<string>();
  const note = (text: string) => {
    // Conservative evidence: a literal reference or a script/config token can
    // indicate use. Avoid false claims about plugins or dynamic loading.
    for (const token of text.match(/[a-zA-Z0-9@._/-]+/g) || []) {
      const normalized = token.startsWith("@") ? token.split("/").slice(0,2).join("/") : token.split("/")[0];
      for (const name of [token, normalized, cliAliases[token]]) {
        if (name && candidates.has(name)) referenced.add(name);
      }
    }
  };
  let files = 0, codeFiles = 0, bytes = 0, incomplete = 0;
  const noteConfig = (value: unknown) => {
    const pending: unknown[] = [value];
    while (pending.length) {
      const next = pending.pop();
      if (typeof next === "string") note(next);
      else if (Array.isArray(next)) { for (const value of next) pending.push(value); }
      else if (next && typeof next === "object") { for (const value of Object.values(next)) pending.push(value); }
    }
  };
  // Don't count dependency declarations themselves as usage.
  for (const [key,value] of Object.entries(manifest)) {
    if (!["dependencies","devDependencies","peerDependencies","optionalDependencies","bundledDependencies","bundleDependencies","overrides","resolutions","name","version"].includes(key)) noteConfig(value);
  }
  try {
    const coverage = walkProjectFiles(root, {
      extensions: source, maxFileSize: MAX_FILE,
      onFile(file) {
        const basename = path.basename(file);
        if (["package-lock.json","npm-shrinkwrap.json","pnpm-lock.yaml","yarn.lock"].includes(basename)) return;
        if (basename === "package.json") {
          if (path.resolve(file) !== path.resolve(root,"package.json")) incomplete++;
          return;
        }
        if (files >= MAX_FILES || bytes >= MAX_BYTES) { incomplete++; return; }
        try {
          const stat = fs.lstatSync(file);
          if (!stat.isFile() || stat.size > MAX_FILE || bytes + stat.size > MAX_BYTES) { incomplete++; return; }
          const buffer = fs.readFileSync(file);
          if (buffer.length > MAX_FILE || bytes + buffer.length > MAX_BYTES) { incomplete++; return; }
          files++; bytes += buffer.length;
          const text = buffer.toString("utf8");
          if (!code.test(file)) { note(text); return; }
          const typed = /\.[cm]?tsx?$/i.test(file);
          const ast = parse(text, {
            sourceType:"unambiguous",
            plugins: typed ? (file.endsWith(".tsx") ? ["typescript","jsx","decorators-legacy"] : ["typescript","decorators-legacy"]) : ["jsx","decorators-legacy"],
            createImportExpressions:true,
            attachComment:false,
          });
          codeFiles++;
          const stack: unknown[] = [ast.program];
          while (stack.length) {
            const node = stack.pop();
            if (Array.isArray(node)) { for (const child of node) stack.push(child); continue; }
            if (!node || typeof node !== "object") continue;
            const n = node as Record<string,any>;
            if (n.type === "StringLiteral" && typeof n.value === "string") note(n.value);
            if (n.type === "TemplateLiteral" && n.expressions?.length === 0) note(n.quasis?.[0]?.value?.cooked || "");
            if (n.type === "ImportExpression" && n.source?.type !== "StringLiteral") incomplete++;
            if (n.type === "CallExpression" && (n.callee?.type === "Import" ||
              n.callee?.type === "Identifier" && n.callee.name === "require" ||
              n.callee?.type === "MemberExpression" && n.callee.object?.name === "require" && n.callee.property?.name === "resolve")
              && n.arguments?.[0]?.type !== "StringLiteral") incomplete++;
            for (const [key,value] of Object.entries(n)) {
              if (["loc","start","end","extra","comments","leadingComments","trailingComments","innerComments"].includes(key)) continue;
              if (value && typeof value === "object") stack.push(value);
            }
          }
        } catch { incomplete++; }
      },
    });
    incomplete += coverage.oversizedFiles + coverage.inaccessibleEntries + coverage.depthLimitedDirectories;
    const details = {filesScanned:files,codeFilesScanned:codeFiles,dependenciesReviewed:names.length,
      exemptOrUnsupported:declarations.length-names.length,incompleteEntries:incomplete};
    if (incomplete || !codeFiles) return skip("Dependency usage not fully assessed; unsupported syntax, dynamic references or incomplete input",details);
    const unused = names.filter(name=>!referenced.has(name)).sort();
    return {
      name:"unused dependencies",status:unused.length ? "warn" : "pass",severity:unused.length ? "warning" : "info",
      message:unused.length ? "Found "+unused.length+" possible unused direct dependencies; manual review required"
        : "No removal candidates in inspected direct dependencies; usage is not fully verified",
      details:{...details,unused:unused.slice(0,20),total:unused.length},
      impact:"Removing genuinely unused dependencies can reduce maintenance and supply-chain exposure.",
      suggestions:unused.length ? ["Confirm CLI aliases, plugins, generated code and runtime loading before removing any candidate.","Use quality.allowUnused for intentional exceptions (exact package names)."] : [],
      verification:"Review actual application behavior and run build and tests in a trusted environment before accepting dependency changes.",
    };
  } catch { return skip("Could not complete static dependency reference review"); }
}
