const assert = require("node:assert/strict");
const {test} = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {checkDockerRuntimeUser,runDockerChecks} = require("../dist/core/checks/docker");
const {reportToHtml} = require("../dist/core/html-reporter");

test("static final stage check distinguishes explicit root, numeric UID and unknown",()=>{
  const cases=[
    ["FROM node:24\nUSER root\n","warn"],
    ["FROM node:24\nUSER 0:1000\n","warn"],
    ["FROM node:24\nUSER 1000:1000\n","pass"],
    ["FROM node:24\nUSER node\n","skip"],
    ["FROM node:24\n","skip"],
    ["FROM node:24 AS build\nUSER root\nFROM node:24\nUSER 1000\n","pass"],
    ["FROM node:24 AS base\nUSER 1000\nFROM base\n","pass"],
    ["FROM node:24 AS base\nUSER root\nFROM base\n","warn"],
    ["FROM node:24 AS base\nUSER 1000\nFROM node:24\n","skip"],
    ["FROM node:24\nUSER \${UID}\n","skip"],
    ["FROM node:24\nRUN <<EOF\nUSER root\nEOF\n","skip"],
    ["FROM node:24\nEXPOSE 80\n","skip"],
    ["# escape=\x60\nFROM node:24\nUSER 1000\n","skip"]
  ];
  for(const [content,expected] of cases){
    const result=checkDockerRuntimeUser(content);
    assert.equal(result.status,expected,content);
    assert.equal(result.category,"hardening");
    assert.ok(result.evidence.includes("Dockerfile"));
    assert.match(result.verification,/deployed container user/);
  }
});

test("hardening context appears in management report; Docker ARG values are not reported",async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"sr-docker-hardening-"));
  const previous=process.env.SECURITY_REPORT_ROOT;
  process.env.SECURITY_REPORT_ROOT=dir;
  try{
    const marker="synthetic-private-arg-value";
    fs.writeFileSync(path.join(dir,"Dockerfile"),"FROM node:24\nARG API_TOKEN="+marker+"\nUSER root\n");
    const checks=await runDockerChecks({});
    const user=checks.find(c=>c.name==="container runtime user");
    assert.equal(user.status,"warn");
    const args=checks.find(c=>c.name==="docker build args");
    assert.equal(args.status,"warn");
    assert.deepEqual(args.details.risky,[{line:2,variable:"API_TOKEN"}]);
    assert.doesNotMatch(JSON.stringify(checks),/synthetic-private-arg-value/);
    const report={timestamp:new Date(),projectType:"backend",overallStatus:"fail",summary:{total:checks.length,passed:checks.filter(c=>c.status==="pass").length,warnings:checks.filter(c=>c.status==="warn").length,failed:checks.filter(c=>c.status==="fail").length,skipped:checks.filter(c=>c.status==="skip").length},checks,executionTime:1};
    const html=reportToHtml(report);
    assert.match(html,/Hardening recommendation/);
    assert.match(html,/Why it matters/);
    assert.match(html,/Dockerfile:3/);
    assert.match(html,/Inspect the deployed container user/);
    assert.doesNotMatch(html,/synthetic-private-arg-value/);
  }finally{
    if(previous===undefined)delete process.env.SECURITY_REPORT_ROOT;else process.env.SECURITY_REPORT_ROOT=previous;
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
