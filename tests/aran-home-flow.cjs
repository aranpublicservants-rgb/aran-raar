const assert = require("node:assert/strict");
const fs = require("node:fs");
const cp = require("node:child_process");
const { chromium } = require("playwright");
const forms = ["index.html","fr.html"];
const departmentResources=['ee-cra','ee-nrc','ee-parks'];
const excluded=new RegExp(departmentResources.join('|'),'i');
const normalizeResources=text=>text.replace(new RegExp('<article(?=[^>]*data-resource-id="(?:'+departmentResources.join('|')+')")[^>]*>[\\s\\S]*?<\\/article>', 'g'),'');
const catalog=text=>JSON.parse(text.match(/<script[^>]*id="resource-catalog"[^>]*>([\s\S]*?)<\/script>/)[1]);

const fr = file => file === "fr.html";
for (const file of forms) {
  const html=fs.readFileSync(file,"utf8");
  const body=html.slice(html.indexOf('<main id="main"'));
  assert.match(body,/^<main[^>]*><section id="top" class="hero">/);
  const slots=['<section id="top"', '<section id="join"', '<section id="about"', '<section class="first-visit"', '<section id="resources"', '<section id="podcast"'];
  let prior=-1; for(const slot of slots){const pos=body.indexOf(slot); assert(pos>prior,file+" "+slot); prior=pos;}
  const order=(s)=>[...s.matchAll(/(?:href|src|id|action|name|data-resource-group)="[^"]*"/g)].map(a=>a[0]).sort();
  const baseline=process.env.ARAN_PRESERVE_BASE;
  assert.doesNotMatch(html,excluded,file+" has no specialized employer cards or search entries");
  assert.doesNotMatch(html,/<section id="lessons"|id="lesson-form"|href="#lessons"|From experience to action|De l’expérience à l’action|working-draft|ESDC|EDSC|Read the working draft|Lire le document de travail/i);
  assert.match(html,/<details class="withdraw" id="withdraw-contribution">/);
  if(baseline){
    const prior=cp.execFileSync("git",["show",baseline+":"+file],{encoding:"utf8"});
    const dropDept=row=>({...row,descriptionEn:row.descriptionEn?.replace(" and ESDC’s own workforce","")  ,descriptionFr:row.descriptionFr?.replace(" et de l’effectif ministériel d’EDSC","")});
    assert.deepEqual(catalog(html),catalog(prior).filter(row=>!departmentResources.includes(row.id)).map(dropDept),file+" keeps the exact other resource records");
    const original=normalizeResources(prior);
    const removed=original.match(/<section id="lessons"[^>]*>[\s\S]*?<\/section>/)?.[0]||"";
    const relocatedForm=removed.match(/<form id="withdraw-form"[\s\S]*?<\/form>/)?.[0];
    if(relocatedForm)assert.ok(html.includes(relocatedForm),"Existing withdrawal form stays intact");
    const normalize=text=>text.replace(/(shared\.js|app\.js|enhancements\.js)\?v=[^"]+/g,"$1").replace(/<a href="#lessons"(?=[\s>])[\s\S]*?<\/a>/g,"").replace(/<li><a href="working-draft(?:-fr)?\.html[^"]*">[^<]*<\/a><\/li>/g,"").replace(/ (?:and ESDC’s own workforce|et de l’effectif ministériel d’EDSC)\./g,".");
    const current=new Set(order(normalize(html)));
    for(const attr of order(normalize(original.replace(removed,""))))assert.ok(current.has(attr),file+" retains "+attr);
    for(const token of ["join","about","resources","podcast","volunteer","toolkit","updates","faq"]){
      const section=text=>text.match(new RegExp('<section id="'+token+'"[^>]*>[\\s\\S]*?<\\/section>'))?.[0];
      if(["join","about","resources","podcast","volunteer","updates"].includes(token))assert.equal(section(html),section(original),file+" unchanged "+token);
    }
  }
}
(async()=>{
  const b=await chromium.launch({executablePath:process.env.GCE_TEST_CHROMIUM,...(process.env.ARAN_TEST_BASE?.startsWith("https:")&&process.env.HTTPS_PROXY?{proxy:{server:process.env.HTTPS_PROXY}}:{})});
  try{
    for(const file of forms){
      for(const width of [390,1280]){
        const p=await b.newPage({viewport:{width,height:844},serviceWorkers:"block",ignoreHTTPSErrors:true});
        const base=process.env.ARAN_TEST_BASE||"http://127.0.0.1:8376/";
        const href=new URL(file,base).href;
        const scriptErrors=[];
        p.on("pageerror",e=>scriptErrors.push(e.message));
        p.on("response",r=>{if(r.status()===429&&new URL(r.url()).host===new URL(href).host){console.error("HTTP 429",r.url(),r.headers()["retry-after"]);process.exit(29);}});
        let withdrawalRequested=0;
        await p.route("**/api/lessons/**",route=>{
          assert.equal(route.request().method(),"DELETE");
          assert.equal(route.request().headers()["authorization"],"Bearer fixture-only");
          withdrawalRequested++;
          return route.fulfill({json:{ok:true},headers:{"Access-Control-Allow-Origin":"*"}});
        });
        await p.goto(href,{waitUntil:"domcontentloaded"});
        const h=p.locator("main h1");
        assert.equal(await h.innerText(),fr(file)?"Réseau des ambassadeurs de l’antiracisme":"Anti-Racism Ambassadors Network");
        assert((await h.boundingBox()).y<400,"ARAN name appears in first view");
        const menu=p.locator("#primary-nav");
        assert.equal(await menu.count(),1);
        const primary=p.locator("main #top .actions a.primary");
        assert.equal(await primary.count(),1);
        assert.equal(new URL(await primary.getAttribute("href"),href).hash,"#join");
        assert.equal(await primary.innerText(),fr(file)?"Joindre le RAAR":"Join ARAN");
        const recourse=p.locator("main a").filter({hasText:fr(file)?"Consulter 176 dossiers indexés":"Search 176 indexed records"}).first();
        assert((await recourse.getAttribute("href")).includes("/recourse/cases/"));
        assert.equal(await p.locator("main #resources a").count()>0,true);
        for(const term of (fr(file)?['Parcs Canada','Rapports du CNRC','Rapport de l’ARC']:['Parks Canada','NRC employment equity','CRA employment equity'])){
          await p.locator('#resource-search').fill(term);
          await p.waitForFunction(()=>document.querySelectorAll('#resources article.resource-card:not([hidden])').length===0);
        }
        await p.locator('#resource-search').fill(fr(file)?'Étude des taux de promotion':'promotion-rate study');
        assert.equal(await p.locator('#resources article.resource-card:visible').count(),3);
        await p.locator('#resource-search').fill('');
        assert.equal(await p.locator('#resources article.resource-card:visible').count(),18);
        await p.locator('[data-open-search]').click();
        const quick=p.locator('#quick-search'), results=p.locator('#quick-results a');
        for(const term of (fr(file)?['Parcs Canada','Rapports du CNRC','Rapport de l’ARC']:['Parks Canada','NRC employment equity','CRA employment equity'])){
          await quick.fill(term);
          assert.ok((await results.allTextContents()).every(text=>!/(Parks Canada|Parcs Canada|NRC employment equity|Rapports du CNRC|CRA employment equity|Rapport de l’ARC)/i.test(text)));
          assert.ok((await results.evaluateAll(links=>links.map(a=>a.href))).every(href=>!/(cra-2024-2025|[?&]q=(NRC|CNRC|Parks|Parcs))/i.test(href)));
        }
        await quick.fill(fr(file)?'Étude des taux de promotion':'promotion-rate study');
        assert.equal(await results.count(),3);
        await p.locator('#search-dialog [data-close-dialog]').click();
        await p.locator('#search-dialog').waitFor({state:'hidden'});

        for(const target of ["join","about","podcast","faq"]){
          await p.goto(href+"#"+target);
          assert.equal(await p.locator("#"+target).count(),1);
          assert.equal(new URL(p.url()).hash,"#"+target);
        }
        assert.equal(await p.locator('section#lessons,#lesson-form,a[href$="#lessons"]').count(),0);
        assert.equal(await p.locator('#withdraw-contribution form').count(),1);
        await p.goto(href+"#lessons");
        await p.locator("#withdraw-form").waitFor();
        await p.locator("#withdraw-id").fill("a".repeat(36));
        await p.locator("#withdraw-code").fill("fixture-only");
        await p.locator("#withdraw-form button").click();
        await p.locator("#withdraw-status").filter({hasText:fr(file)?/a été retirée/:/has been removed/}).waitFor();
        assert.equal(withdrawalRequested,1);
        assert.equal(await p.locator('a[href*="working-draft"]').count(),0);
        await p.goto(new URL(fr(file)?"working-draft-fr.html":"working-draft.html",href).href);
        await p.waitForURL(u=>u.pathname.endsWith(fr(file)?"/fr.html":"/index.html"));
        assert.equal(await p.locator("main h1").innerText(),fr(file)?"Réseau des ambassadeurs de l’antiracisme":"Anti-Racism Ambassadors Network");
        await p.goto(new URL("working-draft.html?lang=fr",href).href);
        await p.waitForURL(u=>u.pathname.endsWith("/fr.html"));
        assert.deepEqual(scriptErrors,[]);
        console.log("ARAN removed submission section and draft, kept withdrawal and redirects",file,width);
        await p.close();
      }
    }
  } finally {await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
