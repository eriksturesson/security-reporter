const assert=require("node:assert/strict");
const {test}=require("node:test");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {checkWorkflowPermissions,checkComposeHardening}=require("../dist/core/checks/declarative-hardening");
const {runDockerChecks}=require("../dist/core/checks/docker");
const {reportToHtml}=require("../dist/core/html-reporter");

test("CI permissions: only actual structured workflow/job settings, not comments or scripts",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"sr-ci-hardening-"));
  try{
    const dir=path.join(root,".github","workflows");
    fs.mkdirSync(dir,{recursive:true});
    const file=path.join(dir,"verify.yml");
    fs.writeFileSync(file,"name: Verify\non: push\npermissions: write-all\njobs:\n  verify:\n    permissions: write-all\n    steps:\n      - run: echo permissions: write-all\n");
    // Quoted step payload makes the YAML valid while containing a lookalike.
    fs.writeFileSync(file,fs.readFileSync(file,"utf8").replace("echo permissions: write-all","'echo permissions: write-all'"));
    let r=checkWorkflowPermissions(root);
    assert.equal(r.status,"warn");
    assert.equal(r.details.totalFindings,2);
    assert.match(r.details.findings[1].setting,/job verify/);
    fs.writeFileSync(file,"permissions: {contents: read}\njobs:\n  verify:\n    steps:\n      - run: 'echo permissions: write-all'\n# permissions: write-all\n");
    r=checkWorkflowPermissions(root);
    assert.equal(r.status,"pass");
    fs.writeFileSync(file,"jobs:\n  verify: {}\n");
    assert.equal(checkWorkflowPermissions(root).status,"skip");
    fs.writeFileSync(file,"permissions: [invalid\n");
    assert.equal(checkWorkflowPermissions(root).status,"skip");
    fs.writeFileSync(file,"permissions: &p {contents: read}\njobs:\n  verify:\n    permissions: *p\n");
    assert.equal(checkWorkflowPermissions(root).status,"skip");
    fs.writeFileSync(file,"permissions: write-all\npermissions: read-all\njobs: {}\n");
    assert.equal(checkWorkflowPermissions(root).status,"skip");
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("Compose: explicit broad settings are actionable, local binding and EXPOSE are not internet findings",async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"sr-compose-hardening-"));
  const previous=process.env.SECURITY_REPORT_ROOT;
  process.env.SECURITY_REPORT_ROOT=root;
  try{
    const file=path.join(root,"compose.yaml");
    fs.writeFileSync(file,"services:\n  app:\n    privileged: true\n    network_mode: host\n    pid: host\n    ports: ['0.0.0.0:8080:80', '127.0.0.1:9000:90']\n    environment:\n      TOKEN: synthetic-private-value\n");
    const r=checkComposeHardening(root);
    assert.equal(r.status,"warn");
    assert.equal(r.details.totalFindings,4);
    assert.match(r.verification,/do not establish internet reachability/);
    assert.doesNotMatch(JSON.stringify(r),/synthetic-private-value/);
    const checks=await runDockerChecks({});
    assert.equal(checks.length,1);
    assert.equal(checks[0].name,"Compose runtime isolation");
    const html=reportToHtml({timestamp:new Date(),projectType:"backend",overallStatus:"warn",summary:{total:1,passed:0,warnings:1,failed:0,skipped:0},checks,executionTime:1});
    assert.match(html,/Hardening recommendation/);
    assert.match(html,/compose.yaml/);
    assert.doesNotMatch(html,/synthetic-private-value/);
    fs.writeFileSync(file,"services:\n  app:\n    privileged: false\n    ports: ['127.0.0.1:8080:80']\n    expose: ['80']\n");
    assert.equal(checkComposeHardening(root).status,"pass");
    fs.writeFileSync(file,"services:\n  app:\n    extends: {file: external.yaml, service: app}\n");
    assert.equal(checkComposeHardening(root).status,"skip");
    fs.writeFileSync(file,"services:\n  app:\n    ports:\n      - {target: 80, published: 8080, host_ip: '::'}\n");
    assert.equal(checkComposeHardening(root).details.totalFindings,1);
    fs.unlinkSync(file);
    assert.equal(checkComposeHardening(root),undefined);
  }finally{
    if(previous===undefined)delete process.env.SECURITY_REPORT_ROOT;else process.env.SECURITY_REPORT_ROOT=previous;
    fs.rmSync(root,{recursive:true,force:true});
  }
});
