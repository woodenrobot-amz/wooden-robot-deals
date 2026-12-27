
(async()=>{
if(process.env.VERCEL_ENV!=="preview"||process.env.VERCEL_GIT_COMMIT_REF!=="diagnostics/creators-api-field-check"){console.log("CREATORS_DIAG skipped: not diagnostic preview");return;}
const env=process.env;
const log=(...a)=>console.log("CREATORS_DIAG",...a);
const has=(o,p)=>{for(const k of p.split(".")){if(o==null||typeof o!=="object"||!(k in o))return false;o=o[k]}return o!==null&&o!==undefined&&o!==""&&(!Array.isArray(o)||o.length>0)};
const post=async(url,body,headers={})=>{try{const res=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});return [res.status,res.ok?await res.json():{}]}catch{return [0,{}]}};
const report=(name,items)=>{const listings=items.flatMap(i=>i.offersV2?.listings??[]);log(name,"items",items.length,"featured listings",listings.length);for(const f of ["asin","detailPageURL","parentASIN","itemInfo.title","itemInfo.byLineInfo","itemInfo.features","itemInfo.productInfo","itemInfo.technicalInfo","itemInfo.externalIds","images.primary.large"]){log(name,f,items.filter(i=>has(i,f)).length+"/"+items.length)}log(name,"salesRank",items.filter(i=>(i.browseNodeInfo?.browseNodes??[]).some(n=>has(n,"salesRank"))).length+"/"+items.length);for(const f of ["price.money","price.savingBasis","price.savings","availability","merchantInfo","condition","isBuyBoxWinner","dealDetails","dealDetails.startTime","dealDetails.endTime","dealDetails.percentClaimed","dealDetails.accessType","dealDetails.badge"]){log(name,f,listings.filter(i=>has(i,f)).length+"/"+listings.length)}};
if(!["AMAZON_CREDENTIAL_ID","AMAZON_SECRET","AMAZON_PARTNER_TAG"].every(k=>env[k])){log("credential set unavailable");return;}
const [auth,tok]=await post("https://api.amazon.com/auth/o2/token",{grant_type:"client_credentials",client_id:env.AMAZON_CREDENTIAL_ID,client_secret:env.AMAZON_SECRET,scope:"creatorsapi::default"});
log("OAuth HTTP",auth);if(auth!==200||!tok.access_token)return;
const h={Authorization:"Bearer "+tok.access_token,"x-marketplace":"www.amazon.com"}, common={marketplace:"www.amazon.com",partnerTag:env.AMAZON_PARTNER_TAG};
const resources=["images.primary.large","itemInfo.title","itemInfo.byLineInfo","itemInfo.features","itemInfo.productInfo","itemInfo.technicalInfo","itemInfo.externalIds","browseNodeInfo.browseNodes.salesRank","offersV2.listings.price","offersV2.listings.availability","offersV2.listings.dealDetails","offersV2.listings.merchantInfo","offersV2.listings.condition","offersV2.listings.isBuyBoxWinner"];
const [ss,s]=await post("https://creatorsapi.amazon/catalog/v1/searchItems",{...common,keywords:"cordless drill",searchIndex:"All",minSavingPercent:20,itemCount:10,resources},h);
log("SearchItems HTTP",ss);const found=s.searchResult?.items??[];if(ss===200)report("SearchItems",found);
const ids=found.map(i=>i.asin??i.ASIN).filter(Boolean).slice(0,5);if(!ids.length)ids.push("B09B2SBHQK","B09B8V1LZ3");
await new Promise(r=>setTimeout(r,1200));
const [gs,g]=await post("https://creatorsapi.amazon/catalog/v1/getItems",{...common,itemIds:ids,itemIdType:"ASIN",resources:[...resources,"parentASIN"]},h);
log("GetItems HTTP",gs);if(gs===200)report("GetItems",g.itemsResult?.items??g.items??[]);
log("complete");
})().catch(()=>console.log("CREATORS_DIAG unexpected error (details suppressed)"));
