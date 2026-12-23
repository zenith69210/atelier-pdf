import {start} from "./lib.mjs"; import fs from "fs"; const {w,W,shot,cmd,dlg,toasts,open,end,SP}=await start("x2"+(process.argv[4]?"p":""));
const lab=(l,n=0)=>w.locator("dialog label.f:visible",{has:w.locator("span",{hasText:new RegExp("^"+l+"$")})}).locator("input,select").nth(n), submit=()=>w.click("dialog button[type=submit]");
const seller=async()=>{await lab("Nom",0).fill("Atelier Durand & Fils");await lab("SIRET ou SIREN",0).fill("732 829 320 00074");await lab("N° de TVA",0).fill("FR44732829320");await lab("Rue",0).fill("12 rue des Lilas");await lab("Code postal",0).fill("69003");await lab("Ville",0).fill("Lyon")};
const buyer=async()=>{await lab("Nom",1).fill("Société Exemple");await lab("SIRET ou SIREN",1).fill("55208131766522");await lab("Rue",1).fill("4 avenue Foch");await lab("Code postal",1).fill("75016");await lab("Ville",1).fill("Paris")};
// 2. à partir du PDF ouvert, relu
await open(SP+"/x-source.pdf");await cmd("facturx",1500);await shot("x5");console.log("prérempli:",await lab("Numéro").inputValue(),await lab("Date").inputValue(),await lab("Échéance").inputValue(),await lab("Nom",0).inputValue(),await lab("SIRET ou SIREN",1).inputValue(),await w.locator(".fline").count(),await w.textContent(".ftot"));
await seller();await lab("Numéro").fill("F2026-051");await buyer();await dlg({save:SP+"/x-facture2.pdf"});await dlg({msg:1});await submit();await W(1500);console.log("écart refusé, fenêtre gardée:",await w.locator("dialog[open]").count());await lab("Numéro").fill("F2026-050");await submit();await W(3000);console.log("err:",await w.locator("dialog[open]").count()?await w.textContent("dialog .err"):"");await toasts("depuis pdf");
// 3. PDF/A
await dlg({open:[SP+"/x-source.pdf"]});await cmd("open",1200);await dlg({save:SP+"/x-pdfa.pdf"});await cmd("pdfa",500);await shot("x6");await submit();await W(2500);await toasts("pdfa");
await end();
