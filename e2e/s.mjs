import {start} from "./lib.mjs"; import fs from "fs"; const {w,W,shot,cmd,dlg,toasts,P,drag,open,end,SP}=await start("s"+(process.argv[4]?"p":""));
const D=SP+"/sg/"+(process.argv[4]?"p":"d");for(const f of [D+".p12",D+"1.pdf",D+"2.pdf"])fs.rmSync(f,{force:true});
await open(SP+"/doc.pdf");const F=(l)=>w.locator("dialog label",{hasText:l}).locator("input");const go=()=>w.click("dialog button[type=submit]");
await cmd("create-cert");await F("Nom complet").fill("Élodie Dupont");await F("Mot de passe (8").fill("test-only-1234");await F("Confirmer").fill("autre");await go();await W(200);console.log("confirmation:",await w.textContent("dialog .err"));
await F("Confirmer").fill("test-only-1234");await dlg({save:D+".p12"});await go();await W(1800);console.log("certificat",fs.existsSync(D+".p12"));
await w.click('[data-t=cert]');await W(200);await drag([330,190],[560,255]);await F("Mot de passe").fill("faux");await go();await W(500);console.log("mauvais:",await w.textContent("dialog .err"));
await F("Mot de passe").fill("test-only-1234");await F("Motif").fill("Bon pour accord");await F("Lieu").fill("Lyon");await shot("s1");await dlg({save:D+"1.pdf"});await go();await W(1200);console.log("état:",await w.textContent("#s-msg"),"| bouton enregistrer inactif",await w.isDisabled("#b-save"));
await cmd("signatures",400);await shot("s2");console.log(await w.locator(".sigrow").allInnerTexts());await w.keyboard.press("Escape");await W(200);
await cmd("rotate-right",500);console.log("modifié:",await w.textContent("#s-msg"));await dlg({msg:1});await cmd("save",400);console.log("refus conservé:",await w.textContent("#s-msg"));await cmd("undo",500);
// contresignature
await w.click('[data-t=cert]');await W(200);await drag([330,260],[560,320]);await F("Mot de passe").fill("test-only-1234");await dlg({save:D+"2.pdf"});await go();await W(1200);await cmd("signatures",400);console.log("signatures",await w.locator(".sigrow.ok").count());await w.keyboard.press("Escape");await W(200);await shot("s3");
await end();