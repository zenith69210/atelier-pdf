import {start} from "./lib.mjs"; const {w,W,shot,cmd,dlg,toasts,open,end,SP}=await start("b");
await W(400);await shot("b0");await open(SP+"/doc.pdf");
await w.locator(".thumb").nth(1).dragTo(w.locator(".thumb").first(),{targetPosition:{x:20,y:5}});await W(500);await cmd("insert-blank",400);console.log("3 pages:",await w.locator(".thumb").count());
await cmd("find");await w.fill("#findtext","secret");await W(500);console.log("recherche",await w.textContent("#findcount"));
await dlg({save:SP+"/saved.pdf"});await cmd("save-as",700);await toasts("enregistrement");console.log("propre",await w.isDisabled("#b-save"));
await dlg({open:[SP+"/saved.pdf",SP+"/o.png",SP+"/doc.pdf"]});await cmd("merge");await w.click('dialog >> text=Ajouter des fichiers');await W(500);await shot("b1");await w.click('dialog button[type=submit]');await W(900);console.log("onglets",await w.locator(".tab").allTextContents(),"6 pages:",await w.locator(".thumb").count());
await cmd("watermark");await w.click('dialog button[type=submit]');await W(600);await cmd("header-footer");await w.click('dialog button[type=submit]');await W(600);await w.locator(".thumb").nth(4).click();await W(600);await shot("b2");await toasts("fin");
await end();