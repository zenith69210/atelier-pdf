// Nouvelles options 1.6 (pages et confidentialité) : créer un PDF depuis Office, convertir, lot, signets, liens, recadrage, tampon, pièces jointes, caviardage par recherche, nettoyage.
import {start} from "./lib.mjs"; import fs from "fs";
const {e,w,W,shot,cmd,dlg,toasts,drag,end,SP}=await start("n2"), app=process.argv[2], IN=SP+"/in", O=SP+"/e", fix=app+"/test/fixtures/"; const pages=()=>w.$$eval(".page",a=>a.length), sub=async()=>{await w.click("#dlg button.primary");await W(900)};
await W(500);await dlg({open:[fix+"riche.pdf"]});await cmd("open",900);
await cmd("auto-bookmarks",700);await shot("n3");console.log("signets",await w.$$eval("#outline a",a=>a.map(x=>x.textContent)));await cmd("add-bookmark",300);await w.fill("#dlg input","Mon signet");await sub();console.log((await w.$$eval("#outline a",a=>a.map(x=>x.textContent))).at(-1));
await cmd("link",300);await drag([60,60],[200,90]);await w.fill("#dlg input","www.exemple.fr");await sub();console.log("liens",await w.$$eval(".box.fld",a=>a.map(x=>x.title)));
await cmd("stamp",300);await w.check("#props input[type=checkbox]");await drag([400,130],[402,131]);await shot("n4");
await cmd("crop",300);await drag([20,20],[590,700]);await shot("n5");await sub();console.log("recadré",await w.$eval(".page",p=>p.style.width+" "+p.style.height));await cmd("crop-reset",600);
await dlg({open:[IN+"/logo.png"]});await cmd("attachments",400);await w.click('#dlg button:has-text("Ajouter")');await W(500);await shot("n6");await sub();
await cmd("find-redact",300);await w.fill("#dlg textarea","Lyon\nMartin");await shot("n7");await sub();await toasts("caviardage");await shot("n8");await dlg({msg:0});await cmd("apply-redact",900);await toasts("appliqué");
await cmd("clean",500);await shot("n9");await sub();await toasts("nettoyage");
await cmd("nup",400);await sub();console.log("2/feuille",await pages());await shot("n10");
await end();
