// Fixed synthetic fixture. Never reads a project, calls a scanner or includes real findings.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { reportToHtml } = require("../dist/core/html-reporter");
const { reportToJson } = require("../dist/core/reporter");
const { savePdfFromHtml } = require("../dist/core/pdf-reporter");

const groups = {
  security: [
    {name:"npm audit",status:"fail",severity:"critical",message:"Illustrative dependency finding: one high-severity vulnerability.",impact:"A vulnerable dependency may expose application data or functionality, depending on reachability.",suggestions:["Review the advisory and upgrade to a compatible fixed release."],verification:"Rebuild, test and repeat the dependency audit.",evidence:"Synthetic npm audit result",details:{vulnerabilities:{high:1,total:1}}},
    {name:"CI token permissions",status:"warn",severity:"warning",category:"hardening",message:"One workflow explicitly requests write-all permissions.",impact:"Broad write access increases the impact of compromised workflow code.",suggestions:["Limit permissions to the operations each job requires."],verification:"Review effective token permissions and rerun the affected workflow.",evidence:".github/workflows/example.yml — permissions: write-all"},
    {name:"Secret patterns",status:"pass",severity:"info",message:"No matching patterns found in the illustrative scanned files.",details:{filesScanned:42,patternsChecked:14}},
    {name:"License policy",status:"skip",severity:"info",message:"No approved license policy configured."}
  ],
  quality: [
    {name:"Unused dependencies",status:"warn",severity:"warning",message:"One package may no longer be used.",suggestions:["Confirm whether the package is needed before removal."]},
    {name:"Lockfile",status:"pass",severity:"info",message:"A dependency lockfile is present."}
  ],
  docker: [
    {name:"Container runtime user",status:"warn",severity:"warning",category:"hardening",message:"The default final stage explicitly selects root.",impact:"A compromised process could have greater privileges inside the container than necessary.",suggestions:["Use a non-root runtime account where feasible."],verification:"Check the deployed container user and test file permissions.",evidence:"Dockerfile:8 — USER root"},
    {name:"Docker ignore",status:"pass",severity:"info",message:"Expected exclusions are present."}
  ],
  tests: [
    {name:"Application tests",status:"skip",severity:"info",message:"Test execution not enabled for this illustrative scan."}
  ]
};
const summarize=checks=>({total:checks.length,passed:checks.filter(c=>c.status==="pass").length,warnings:checks.filter(c=>c.status==="warn").length,failed:checks.filter(c=>c.status==="fail").length,skipped:checks.filter(c=>c.status==="skip").length});
async function main(){
  if(!process.argv[2])throw new Error("Supply a dedicated preview output directory");
  const dir=path.resolve(process.argv[2]);
  await fs.mkdir(dir,{recursive:true});
  const checks=Object.values(groups).flat();
  const report={
    project:{name:"example-system-synthetic-demo",version:"1.2.3"},
    timestamp:new Date("2026-01-01T12:00:00Z"),projectType:"backend",overallStatus:"fail",
    summary:summarize(checks),groups:Object.entries(groups).map(([name,items])=>({name,...summarize(items)})),
    checks,executionTime:1250
  };
  const html=path.join(dir,"example-report.html"),pdf=path.join(dir,"example-report.pdf");
  await fs.writeFile(html,reportToHtml(report));
  await fs.writeFile(path.join(dir,"example-report.json"),reportToJson(report));
  await fs.writeFile(path.join(dir,"README.txt"),"SYNTHETIC DEMONSTRATION ONLY. No real project has been scanned. All findings and package identity are fictional.\n");
  await savePdfFromHtml(html,pdf);
  const bytes=await fs.readFile(pdf);
  assert.equal(bytes.subarray(0,5).toString("ascii"),"%PDF-");
  assert.ok(bytes.length>1000);
  console.log("Generated fixed synthetic HTML, JSON and PDF preview.");
}
main().catch(()=>{console.error("Synthetic preview generation failed");process.exitCode=1;});
