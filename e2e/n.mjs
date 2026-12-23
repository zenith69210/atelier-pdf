// Nouvelles options 1.6 : créer un PDF depuis Office, convertir, lot, signets, liens, recadrage, tampon, pièces jointes, caviardage par recherche, nettoyage.
import {start} from "./lib.mjs"; import fs from "fs";
const {e,w,W,shot,cmd,dlg,toasts,drag,end,SP}=await start("n"), app=process.argv[2], IN=SP+"/in", O=SP+"/e", fix=app+"/test/fixtures/"; const pages=()=>w.$$eval(".page",a=>a.length), sub=async()=>{await w.click("#dlg button.primary");await W(900)};
await W(500);await shot("n0");
await dlg({open:[IN+"/rapport.docx",IN+"/classeur.xlsx",IN+"/diapos.pptx",IN+"/liste.csv"]});await w.click('.cards button:has-text("Créer un PDF")');await w.waitForFunction(()=>document.querySelectorAll(".tab").length===4,null,{timeout:20000});await W(700);console.log("onglets",await w.$$eval(".tab span",a=>a.map(x=>x.textContent)));await toasts("ouverture");await w.click('.tab:has-text("rapport")');await W(700);await shot("n1");
await dlg({save:O+"/r.pdf"});await cmd("save",900);console.log("pdf",fs.statSync(O+"/r.pdf").size);
await dlg({open:[fix+"riche.pdf"]});await cmd("open",900);
for(const [to,ext] of [["word","docx"],["excel","xlsx"],["powerpoint","pptx"],["text","txt"]]){await dlg({save:O+"/c."+ext});await w.click('#bar button[title^="Convertir en"]');await w.waitForSelector("#dlg select");await w.selectOption('#dlg select[aria-label="Format"]',to);await W(100);if(to==="excel")await shot("n2");await sub();console.log(to,fs.existsSync(O+"/c."+ext)&&fs.statSync(O+"/c."+ext).size)}
await dlg({open:[O]});await cmd("convert",500);await w.selectOption('#dlg select[aria-label="Format"]',"jpg");await sub();console.log("jpg",fs.readdirSync(O).filter(f=>/jpg$/.test(f)).length);
await end();
