import {start} from "./lib.mjs"; const {w,W,shot,cmd,dlg,toasts,drag,open,end,SP}=await start("o"+(process.argv[4]?"p":""));
await open(SP+"/scan.pdf");
await w.click('[data-t=select]');await drag([30,100],[200,100]);await toasts("avant");
await cmd("ocr");await shot("o1");await w.click('dialog button[type=submit]');await W(150);await shot("o2");await w.click('dialog >> text=Annuler');await W(600);console.log("annulation: dialogue ouvert",await w.locator("dialog[open]").count(),"modifié",!(await w.isDisabled("#b-save")));
await cmd("ocr");await w.click('dialog button[type=submit]');await w.waitForFunction(()=>/mots reconnus/.test(document.body.innerText),null,{timeout:25000});await toasts("après");
await drag([30,100],[250,100]);console.log("sélection",await w.locator(".q").count());
await cmd("find");await w.fill("#findtext","montant total");await W(500);console.log("recherche",await w.textContent("#findcount"));await shot("o3");
await dlg({save:SP+"/scan-ocr.pdf"});await cmd("save-as",700);await cmd("ocr");await w.click('dialog button[type=submit]');await W(300);console.log("relance:",await w.textContent("dialog .err"));await w.keyboard.press("Escape");await W(200);
await end();