const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { checkSecrets } = require("../dist/core/checks/security");
const { reportToJson, reportToMarkdown, reportToTerminal } = require("../dist/core/reporter");
const { reportToHtml } = require("../dist/core/html-reporter");

test("built-in patterns detect commented and env-suffix fixtures without exposing contents", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sr-secret-"));
  const previous = process.env.SECURITY_REPORT_ROOT;
  process.env.SECURITY_REPORT_ROOT = root;
  const synthetic = "ghp_" + "A".repeat(36);
  const other = "sk_test_" + "B".repeat(24);
  try {
    fs.mkdirSync(path.join(root,"config"));
    fs.writeFileSync(path.join(root,"config","patterns.json"), "[]");
    fs.writeFileSync(path.join(root,".env.local"), "TOKEN=" + synthetic);
    fs.writeFileSync(path.join(root,"source.ts"), "// TODO example " + other);
    const check = await checkSecrets({});
    assert.equal(check.status,"fail");
    assert.equal(check.details.totalMatches,2);
    assert.ok(check.details.matches.every(m => m.snippet === "[redacted]"));
    assert.ok(check.details.matches.some(m=>m.file===".env.local"));
    assert.ok(check.details.matches.some(m=>m.file==="source.ts"));
    const report={timestamp:new Date(),projectType:"backend",overallStatus:"fail",summary:{total:1,passed:0,warnings:0,failed:1,skipped:0},checks:[check],executionTime:0};
    const outputs=[reportToJson(report),reportToMarkdown(report),reportToHtml(report)];
    const lines=[];
    const original=console.log;
    try { console.log=(...args)=>lines.push(args.join(" ")); reportToTerminal(report); } finally {console.log=original;}
    outputs.push(lines.join("\n"));
    for(const output of outputs){
      assert.ok(!output.includes(synthetic));
      assert.ok(!output.includes(other));
      assert.ok(!output.includes("TODO example"));
    }
    fs.writeFileSync(path.join(root,"many.ts"),Array(50).fill(synthetic).join("\n"));
    const more=await checkSecrets({});
    assert.equal(more.details.totalMatches,52);
    assert.equal(more.details.matches.length,10);
    assert.equal((await checkSecrets({checkSecrets:false})).status,"skip");
  } finally {
    if(previous===undefined)delete process.env.SECURITY_REPORT_ROOT; else process.env.SECURITY_REPORT_ROOT=previous;
    fs.rmSync(root,{recursive:true,force:true});
  }
});
