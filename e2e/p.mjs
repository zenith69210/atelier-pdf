import {start} from "./lib.mjs"; import fs from "fs"; const {e,w,W,shot,cmd,dlg,toasts,P,drag,open,end,SP}=await start("p"+(process.argv[4]?"p":""));
const out=SP+"/fo/ui"+(process.argv[4]?"p":"d")+".pdf";fs.rmSync(out,{force:true});
await open(SP+"/doc.pdf");console.log("barre d'outils",(await w.locator("#bar").boundingBox()).height);
const pick=async(n,ms)=>{await w.fill("dialog input[type=search]",n);await W(150);const b=w.locator(".fonts button",{has:w.locator("span",{hasText:new RegExp("^"+n+"$")})});await b.click();await w.waitForSelector("dialog[open]",{state:"hidden",timeout:ms||5000})};
await w.click('[data-t=edit]');await W(400);await w.locator(".blk").first().dblclick();await W(400);console.log("origine:",await w.textContent("#props .fam"));
await w.click("#props .fam");await W(500);await shot("p1");console.log(await w.locator(".fonts h3").allInnerTexts());
await pick("Montserrat",25000);await W(300);console.log("choisie:",await w.textContent("#props .fam"));await w.fill("input.inline","Facture n° 2026-042 été");await shot("p2");await w.keyboard.press("Enter");await W(900);
await w.click('[data-t=text]');await W(200);await w.click("#props .fam");await W(300);await pick("Futura");await drag([330,300],[560,330]);await w.keyboard.type("Texte en Futura, assez long pour deux lignes");await cmd("select-all",50);await w.locator("#viewer").click({position:{x:60,y:500}});await W(900);
console.log("propriétés:",await w.innerText("#props"));await w.locator("#props button",{hasText:/^G$/}).click();await W(700);await shot("p3");
await dlg({save:out});await cmd("save-as",900);await toasts("fin");
// hors connexion : message clair, rien d'installé
await e.evaluate(({session})=>session.defaultSession.enableNetworkEmulation({offline:true}));
await w.click('[data-t=text]');await W(200);await w.click("#props .fam");await W(300);await w.fill("dialog input[type=search]","Lobster");await W(100);await w.locator(".fonts button").first().click();await W(1500);console.log("hors ligne:",await w.locator("dialog .err").allInnerTexts());await w.keyboard.press("Escape");
await end();console.log("dossier",fs.readdirSync(SP+"/ud-p"+(process.argv[4]?"p":"")+"/polices").map(d=>d+":"+fs.readdirSync(SP+"/ud-p"+(process.argv[4]?"p":"")+"/polices/"+d)));