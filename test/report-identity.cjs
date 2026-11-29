const assert=require("node:assert/strict");
const {test}=require("node:test");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {runValidation}=require("../dist/core/validators");
const {reportToHtml}=require("../dist/core/html-reporter");
const {reportToJson,reportToMarkdown}=require("../dist/core/reporter");
const {readProjectManifest,projectIdentity}=require("../dist/core/utils/report-project");
test("selected project manifest identifies the report and scope, not the caller cwd",async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"sr-project-"));
  const previous=process.env.SECURITY_REPORT_ROOT;
  process.env.SECURITY_REPORT_ROOT=root;
  try{
    const file=path.join(root,"package.json");
    fs.writeFileSync(file,JSON.stringify({name:"@example/fixture",version:"1.2.3-beta.1",dependencies:{react:"1",express:"1"},description:"synthetic-private-description"}));
    const config=Object.fromEntries(["security","quality","docker","tests"].map(k=>[k,{enabled:false}]));
    const report=await runValidation(config);
    assert.deepEqual(report.project,{name:"@example/fixture",version:"1.2.3-beta.1"});
    assert.equal(report.projectType,"fullstack");
    assert.equal(report.overallStatus,"skip");
    assert.deepEqual(report.groups.map(g=>[g.name,g.total,g.skipped]),[["security",1,1],["quality",1,1],["docker",1,1],["tests",1,1]]);
    const html=reportToHtml(report),md=reportToMarkdown(report),json=reportToJson(report);
    for(const output of [html,md,json]){
      assert.match(output,/@example\/fixture/);
      assert.doesNotMatch(output,/synthetic-private-description/);
      assert.ok(!output.includes(root));
    }
    assert.match(html,/Checks by area/);
    assert.match(html,/not live deployment version/);
    assert.match(html,/Not assessed — no completed checks/);
    assert.match(md,/Checks by area/);
    fs.writeFileSync(file,JSON.stringify({name:"<script>unsafe</script>",version:"1.0.0"}));
    assert.equal(projectIdentity(readProjectManifest()),undefined);
    fs.writeFileSync(file,JSON.stringify({name:"fixture",version:"invalid\nversion"}));
    assert.deepEqual(projectIdentity(readProjectManifest()),{name:"fixture"});
    fs.writeFileSync(file,"[]");
    assert.equal(readProjectManifest(),undefined);
    fs.unlinkSync(file);
    assert.equal(readProjectManifest(),undefined);
  }finally{
    if(previous===undefined)delete process.env.SECURITY_REPORT_ROOT;else process.env.SECURITY_REPORT_ROOT=previous;
    fs.rmSync(root,{recursive:true,force:true});
  }
});
