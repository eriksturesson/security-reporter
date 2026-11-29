const assert=require("node:assert/strict");
const {test}=require("node:test");
const {reportToHtml}=require("../dist/core/html-reporter");
const make=checks=>({timestamp:new Date("2026-01-01T00:00:00Z"),projectType:"backend",overallStatus:checks.some(c=>c.status==="fail")?"fail":checks.some(c=>c.status==="warn")?"warn":checks.some(c=>c.status==="pass")?"pass":"skip",summary:{total:checks.length,passed:checks.filter(c=>c.status==="pass").length,warnings:checks.filter(c=>c.status==="warn").length,failed:checks.filter(c=>c.status==="fail").length,skipped:checks.filter(c=>c.status==="skip").length},checks,executionTime:10});
const check=(name,status,severity,extra={})=>({name,status,severity,message:"Synthetic "+name,...extra});

test("management report prioritizes failures over warnings and discloses scope",()=>{
  const report=make([
    check("Warn first in input","warn","warning"),
    check("Other failure","fail","warning"),
    check("Critical dependency","fail","critical",{suggestions:["Update package"],details:{marker:"technical-only-marker"}}),
    check("Skipped runtime","skip","info"),
    check("Lockfile","pass","info"),
    ...Array.from({length:5},(_,i)=>check("Extra warning "+i,"warn","warning"))
  ]);
  const html=reportToHtml(report);
  const section=html.slice(html.indexOf('<section class="executive"'),html.indexOf("Detailed check results"));
  assert.match(section,/Management summary/);
  assert.match(section,/9 of 10 checks returned a non-skipped result; 1 skipped/);
  assert.match(section,/Action required/);
  assert.ok(section.indexOf("Critical dependency")<section.indexOf("Other failure"));
  assert.ok(section.indexOf("Other failure")<section.indexOf("Warn first in input"));
  assert.match(section,/Update package/);
  assert.match(section,/Showing the first 5 of 8 findings/);
  assert.doesNotMatch(section,/technical-only-marker/);
  assert.match(html,/technical-only-marker/);
  assert.ok(html.indexOf("Management summary")<html.indexOf("Detailed check results"));
  assert.equal((html.match(/Other failure/g)||[]).length>=2,true);
});
test("empty and skipped reports never imply assessment; untrusted text stays escaped",()=>{
  for(const checks of [[],[check("Runtime","skip","info")]]){
    const html=reportToHtml(make(checks));
    assert.match(html,/Not assessed — no completed checks/);
    assert.doesNotMatch(html,/No issues reported by completed checks/);
  }
  const html=reportToHtml(make([check("<script>name</script>","warn","warning",{message:"<img src=x>",suggestions:["<script>fix</script>"]})]));
  assert.doesNotMatch(html,/<script>|<img src=x>/);
  assert.match(html,/&lt;script&gt;fix&lt;\/script&gt;/);
  assert.match(html,/Review recommended/);
});

test("print layout keeps findings together and avoids numerical security scores",()=>{
  const html=reportToHtml(make([check("Issue","fail","critical"),check("OK","pass","info")]));
  assert.match(html,/not a numerical security rating/);
  assert.doesNotMatch(html,/progress-fill|progress-bar/);
  assert.match(html,/\.action, \.check-card, \.check-header, \.summary-card \{ break-inside: avoid; \}/);
});
