const { test } = require("node:test");
const assert = require("node:assert/strict");
const { interpretNpmAudit } = require("../dist/core/checks/security.js");
const levels = ["info","low","moderate","high","critical"];
const fixture = (packages = {}) => {
  const counts = Object.fromEntries(levels.map(level=>[level,0]));
  for(const item of Object.values(packages)) counts[item.severity]++;
  return {auditReportVersion:2,vulnerabilities:packages,metadata:{vulnerabilities:{...counts,total:Object.keys(packages).length}}};
};
const parse=(value, code=0)=>interpretNpmAudit(JSON.stringify(value),code);

test("only successful, complete zero-finding audit passes",()=>{
  assert.equal(parse(fixture()).status,"pass");
  assert.equal(parse(fixture(),1).status,"warn");
  assert.equal(parse(fixture(),2).status,"warn");
  for(const value of [{},[],null,{metadata:{vulnerabilities:{}}},{...fixture(),auditReportVersion:1},{...fixture(),vulnerabilities:null}]){
    assert.equal(parse(value).status,"warn");
  }
  assert.equal(interpretNpmAudit("not JSON",0).status,"warn");
  const invalid=fixture();
  invalid.metadata.vulnerabilities.high=-1;
  assert.equal(parse(invalid).status,"warn");
  invalid.metadata.vulnerabilities.high=1;
  invalid.metadata.vulnerabilities.total=1;
  assert.equal(parse(invalid).status,"warn");
  const mismatch=fixture({"synthetic":{severity:"high"}});
  mismatch.metadata.vulnerabilities.high=0;
  mismatch.metadata.vulnerabilities.low=1;
  assert.equal(parse(mismatch,1).status,"warn");
});

test("severity counts and affected packages preserved; never raw registry text",()=>{
  const moderate=fixture({"@synthetic/test":{severity:"moderate",via:[{title:"synthetic-private-token"}]}});
  const m=parse(moderate,1);
  assert.equal(m.status,"warn");
  assert.equal(m.details.vulnerabilities.total,1);
  assert.deepEqual(m.details.affected,["@synthetic/test (moderate)"]);
  assert.doesNotMatch(JSON.stringify(m),/synthetic-private-token/);
  const high=fixture({"test":{severity:"high"},"another":{severity:"critical"}});
  assert.equal(parse(high,1).status,"fail");
  assert.equal(parse(high,0).severity,"critical");
  const unsafe=fixture({"bad\nname":{severity:"low"}});
  assert.deepEqual(parse(unsafe).details.affected,["[package name omitted] (low)"]);
  const bad=parse({error:{code:"E401",summary:"synthetic-private-token"}},1);
  assert.equal(bad.status,"warn");
  assert.match(bad.message,/unknown/);
  assert.doesNotMatch(JSON.stringify(bad),/synthetic-private-token/);
  assert.equal(parse({error:{code:"ENOLOCK"}},1).status,"skip");
});
