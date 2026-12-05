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
  if(baseline)assert.deepEqual(order(html),order(cp.execFileSync("git",["show",baseline+":"+file],{encoding:"utf8"})),file+" destinations and existing IDs");
}
(async()=>{
  const b=await chromium.launch();
  try{
    for(const file of forms){
      for(const width of [390,1280]){
        const p=await b.newPage({viewport:{width,height:844},serviceWorkers:"block"});
        const base=process.env.ARAN_TEST_BASE||"http://127.0.0.1:8376/";
        const href=new URL(file,base).href;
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
        for(const target of ["join","lessons","about","podcast","faq"]){
          await p.goto(href+"#"+target);
          assert.equal(await p.locator("#"+target).count(),1);
          assert.equal(new URL(p.url()).hash,"#"+target);
        }
        console.log("ARAN homepage flow",file,width);
        await p.close();
      }
    }
  } finally {await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
