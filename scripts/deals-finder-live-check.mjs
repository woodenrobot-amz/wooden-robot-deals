import ts from "typescript";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
if(process.env.VERCEL_ENV!=="preview"||process.env.VERCEL_GIT_COMMIT_REF!=="diagnostics/deals-finder-live-check") {
  console.log("FINDER_DIAG skipped outside diagnostic preview"); process.exit(0);
}
const dir=mkdtempSync(join(tmpdir(),"finder-diag-"));
try {
  for(const name of ["app-surface","amazon-deal-search","amazon-creators"]){
    const source=readFileSync("lib/"+name+".ts","utf8");
    const out=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    writeFileSync(join(dir,name+".js"),out);
  }
  const require=createRequire(join(dir,"entry.js"));
  const {searchAmazonDeals}=require("./amazon-creators.js");
  const query={mode:"brand",brand:"DEWALT",keywords:"",category:"ToolsAndHomeImprovement",minDiscount:25,minHours:0,page:1};
  for(const [label,input] of [["DEWALT",query],["Lightning",{...query,mode:"lightning",brand:"",keywords:"cordless drill",minDiscount:0,minHours:0}]]){
    try {
      const result=await searchAmazonDeals(input);
      console.log("FINDER_DIAG",label,"SUCCESS returned",result.rawCount,"matched",result.deals.length,"hasMore",result.hasMore,"allExplicitLightning",input.mode==="lightning"?result.deals.every(i=>i.isLightning):"n/a");
    } catch(e) { console.log("FINDER_DIAG",label,"FAILED",typeof e?.status==="number"?e.status:"upstream");process.exitCode=1; }
    await new Promise(r=>setTimeout(r,1500));
  }
}finally{rmSync(dir,{recursive:true,force:true})}
