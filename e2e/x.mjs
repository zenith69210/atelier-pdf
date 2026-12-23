import {start} from "./lib.mjs"; import fs from "fs"; const {w,W,shot,cmd,dlg,toasts,open,end,SP}=await start("x"+(process.argv[4]?"p":""));
const lab=(l,n=0)=>w.locator("dialog label.f:visible",{has:w.locator("span",{hasText:new RegExp("^"+l+"$")})}).locator("input,select").nth(n), submit=()=>w.click("dialog button[type=submit]");
const seller=async()=>{await lab("Nom",0).fill("Atelier Durand & Fils");await lab("SIRET ou SIREN",0).fill("732 829 320 00074");await lab("N° de TVA",0).fill("FR44732829320");await lab("Rue",0).fill("12 rue des Lilas");await lab("Code postal",0).fill("69003");await lab("Ville",0).fill("Lyon")};
const buyer=async()=>{await lab("Nom",1).fill("Société Exemple");await lab("SIRET ou SIREN",1).fill("55208131766522");await lab("Rue",1).fill("4 avenue Foch");await lab("Code postal",1).fill("75016");await lab("Ville",1).fill("Paris")};
// 1. de zéro
await cmd("facturx-new",900);await shot("x1");await lab("Numéro").fill("F2026-041");await submit();await W(400);console.log("refus:",await w.textContent("dialog .err"));
await seller();await buyer();await lab("Échéance").fill("2027-01-31");
await w.locator(".fline input").nth(0).fill("Audit de sécurité");await w.locator(".fline input").nth(1).fill("3");await w.locator(".fline input").nth(2).fill("800");
await w.click("dialog >> text=Ajouter une ligne");await w.locator(".fline input").nth(3).fill("Livre");await w.locator(".fline input").nth(4).fill("2");await w.locator(".fline input").nth(5).fill("12,50");await w.locator(".fline select").nth(3).selectOption("5.5");await W(500);console.log("totaux:",await w.textContent(".ftot"));await shot("x2");
await dlg({save:SP+"/x-facture.pdf"});await submit();await W(3500);console.log("err:",await w.locator("dialog[open]").count()?await w.textContent("dialog .err"):"");await toasts("créée");await shot("x3");
await cmd("invoice",700);await shot("x4");console.log((await w.textContent("dialog .ftot")));await dlg({save:SP+"/x-facture.xml"});await submit();await W(500);
await cmd("facturx",500);await toasts("déjà");
await cmd("facturx-new",900);console.log("vendeur retenu:",await lab("Nom",0).inputValue(),await lab("SIRET ou SIREN",0).inputValue());await w.keyboard.press("Escape");await W(200);await end();
