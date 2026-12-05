const assert = require("node:assert/strict");
const fs = require("node:fs");
const cp = require("node:child_process");
const { chromium } = require("playwright");
const forms = ["index.html","fr.html"];
const fr = file => file === "fr.html";
for (const file of forms) {
  const html=fs.readFileSync(file,"utf8");
  const body=html.slice(html.indexOf('<main id="main"'));
  assert.match(body,/^<main[^>]*><section id="top" class="hero">/);
  const slots=['<section id="top"', '<section id="join"', '<section id="about"', '<section class="first-visit"', '<section id="resources"', '<section id="podcast"'];
  let prior=-1; for(const slot of slots){const pos=body.indexOf(slot); assert(pos>prior,file+" "+slot); prior=pos;}
  const order=(s)=>[...s.matchAll(/(?:href|src|id|action|name|data-resource-group)="[^"]*"/g)].map(a=>a[0]).sort();
  const baseline=process.env.ARAN_PRESERVE_BASE;
  assert.doesNotMatch(html,/<section id="lessons"|id="lesson-form"|href="#lessons"|From experience to action|De l’expérience à l’action/i);
  assert.match(html,/<details class="withdraw" id="withdraw-contribution">/);
  if(baseline){
    const original=cp.execFileSync("git",["show",baseline+":"+file],{encoding:"utf8"});
    const removed=original.match(/<section id="lessons"[^>]*>[\s\S]*?<\/section>/)?.[0]||"";
    const relocatedForm=removed.match(/<form id="withdraw-form"[\s\S]*?<\/form>/)?.[0];
    if(relocatedForm)assert.ok(html.includes(relocatedForm),"Existing withdrawal form stays intact");
    const normalize=text=>text.replace(/(shared\.js|app\.js|enhancements\.js)\?v=[^"]+/g,"$1").replace(/<a href="#lessons"(?=[\s>])[\s\S]*?<\/a>/g,"");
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
        const draftLink=p.locator('main .first-visit a').filter({hasText:fr(file)?'Lire le document de travail':'Read the working draft'});
        assert.equal(await draftLink.count(),1);
        const draftURL=new URL(await draftLink.getAttribute("href"),href);
        await p.route("**/api/lessons",route=>route.fulfill({json:{items:[]},headers:{"Access-Control-Allow-Origin":"*"}}));
        await p.goto(draftURL.href);
        assert.equal(await p.locator('a[href$="#lessons"]').count(),0);
        const draftWithdrawal=p.locator('a[href$="#withdraw-contribution"]');
        assert.equal(await draftWithdrawal.count(),1);
        await draftWithdrawal.click();
        await p.locator("#withdraw-form").waitFor();
        assert.equal(await p.locator("#lesson-form").count(),0);
        assert.deepEqual(scriptErrors,[]);
        console.log("ARAN removed submission section, retained draft and withdrawal",file,width);
        await p.close();
      }
    }
  } finally {await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
