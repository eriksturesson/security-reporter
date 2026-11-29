const assert = require("node:assert/strict");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cli = path.resolve(__dirname, "../dist/cli.js");
const names = ["security", "quality", "docker", "tests"];

test("each disabled group is never invoked; defaults and enabled peers still execute", async () => {
  const specs = [["security","runSecurityChecks"],["quality","runQualityChecks"],["docker","runDockerChecks"],["tests","runTestChecks"]];
  const original = [];
  const calls = [];
  for (const [name, method] of specs) {
    const mod = require("../dist/core/checks/" + name);
    original.push([mod, method, mod[method]]);
    mod[method] = async () => {
      calls.push(name);
      return [{name, status:"pass", severity:"info", message:"Synthetic check completed"}];
    };
  }
  try {
    const { runValidation } = require("../dist/core/validators");
    for (const disabled of names) {
      calls.length = 0;
      const report = await runValidation({projectType:"backend", [disabled]:{enabled:false}});
      assert.deepEqual([...calls].sort(), names.filter(n=>n!==disabled).sort());
      assert.deepEqual(report.summary,{total:4,passed:3,warnings:0,failed:0,skipped:1});
      assert.equal(report.checks.find(c=>c.name===disabled).status,"skip");
    }
    calls.length=0;
    const defaults=await runValidation({projectType:"backend"});
    assert.equal(calls.length,4);
    assert.equal(defaults.summary.passed,4);
  } finally { for(const [mod,method,fn] of original) mod[method]=fn; }
});

test("CLI flags override config; all skipped is explicit in JSON, terminal, Markdown, HTML and strict exit", async () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"sr-scope-"));
  const env={...process.env,SECURITY_REPORT_ROOT:root,SECURITY_REPORT_PROFESSIONAL:"1"};
  delete env.INIT_CWD;
  const flags=names.map(n=>"--no-"+n);
  const run=(...args)=>spawnSync(process.execPath,[cli,"--no-history",...args],{cwd:root,env,encoding:"utf8",timeout:15000});
  try {
    fs.writeFileSync(path.join(root,"package.json"),JSON.stringify({name:"synthetic-fixture",private:true,version:"1.0.0"}));
    const config=path.join(root,".securityrc.json");
    fs.writeFileSync(config,JSON.stringify(Object.fromEntries(names.map(n=>[n,{enabled:true}]))));
    const out=path.join(root,"result.json");
    const normal=run(...flags,"--format","json","--output",out);
    assert.equal(normal.status,0,normal.stderr);
    assert.match(normal.stdout,/OVERALL STATUS: SKIPPED - No checks completed/);
    assert.doesNotMatch(normal.stdout,/OVERALL STATUS: PASSED/);
    const report=JSON.parse(fs.readFileSync(out,"utf8"));
    assert.equal(report.overallStatus,"skip");
    assert.deepEqual(report.summary,{total:4,passed:0,warnings:0,failed:0,skipped:4});
    assert.deepEqual(report.checks.map(c=>c.name),names);
    assert.ok(report.checks.every(c=>c.status==="skip"));
    const restored={...report,timestamp:new Date(report.timestamp)};
    const {reportToMarkdown}=require("../dist/core/reporter");
    const {reportToHtml}=require("../dist/core/html-reporter");
    const md=reportToMarkdown(restored),html=reportToHtml(restored);
    assert.match(md,/## Skipped Checks/);
    for(const n of names) assert.ok(md.includes("**"+n+":**"));
    assert.match(html,/Overall Status: SKIP/);
    assert.match(html,/<div class="summary-card-title">Skipped<\/div>\s*<div class="summary-card-value">4<\/div>/);
    const strict=run(...flags,"--strict","--format","json","--output",out);
    assert.equal(strict.status,1,strict.stderr);
    fs.writeFileSync(config,JSON.stringify(Object.fromEntries(names.map(n=>[n,{enabled:false}]))));
    const jsonOnly=run("--format","json","--output",out);
    assert.equal(jsonOnly.status,0,jsonOnly.stderr);
    assert.equal(JSON.parse(fs.readFileSync(out,"utf8")).summary.skipped,4);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});
