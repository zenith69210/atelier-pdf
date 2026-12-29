// Gestes façon Acrobat : vignettes, blocs de texte, menus au clic droit.
import { start } from "./lib.mjs"; import fs from "fs"; import path from "path";
const t=await start("ac"), {w,W,shot,cmd,open,end,toasts,SP}=t; let bad=0;
const ok=(l,v)=>{console.log(v?"OK ":"ECHEC",l);if(!v)bad++};
const f=SP+"/ac.pdf"; fs.copyFileSync(path.join(process.argv[2],"test/fixtures/riche.pdf"),f);
await open(f);
const pages=()=>w.locator(".thumb").count(), sel=()=>w.locator(".blk.sel").count();
const n0=await pages(); console.log("pages",n0);
try {
const cdp=await w.context().newCDPSession(w); await cdp.send("DOM.enable"); await cdp.send("CSS.enable"); const root=(await cdp.send("DOM.getDocument")).root.nodeId, nid=(await cdp.send("DOM.querySelectorAll",{nodeId:root,selector:".thumb"})).nodeIds[1];
await cdp.send("CSS.forcePseudoState",{nodeId:nid,forcedPseudoClasses:["hover"]}); ok("boutons au survol",await w.locator(".thumb").nth(1).locator(".acts").isVisible()); await shot("ac1"); await w.locator(".thumb").nth(1).locator('.acts button[title="Supprimer"]').click(); await W(700);
ok("corbeille supprime",await pages()===n0-1); await toasts("message"); 
await w.locator(".toast button").first().click(); await W(700); ok("Annuler du message",await pages()===n0);
await w.locator(".thumb").nth(1).click(); await w.keyboard.press("Delete"); await W(700); ok("touche Suppr",await pages()===n0-1); await cmd("undo",700); ok("annulation",await pages()===n0);
await w.locator(".thumb").nth(0).click({button:"right"}); await W(200); await shot("ac2"); await w.locator("#menu button",{hasText:"Supprimer"}).click(); await W(700); ok("clic droit supprime",await pages()===n0-1); await cmd("undo",700);
await cmd("organize",700); await shot("ac3"); ok("organiser",await w.locator("#work.org").count()===1); await cmd("organize",500);
await w.locator(".thumb").nth(0).click(); await W(300); await cmd("tool-edit",100).catch(()=>{});
if(!await w.locator(".blk").count()) await w.locator('[title*="Modifier, déplacer"]').first().click(); await W(900);
console.log("blocs",await w.locator(".blk").count());
const find=async s=>{for(const h of await w.locator(".blk").elementHandles())if((await h.evaluate(x=>x.item.text)).includes(s))return h};
const dragEl=async(h,dx,dy,mod)=>{const b=await h.boundingBox();await w.mouse.move(b.x+b.width/3,b.y+b.height/2);if(mod)await w.keyboard.down(mod);await w.mouse.down();await w.mouse.move(b.x+b.width/3+dx/2,b.y+b.height/2+dy/2,{steps:5});await w.mouse.move(b.x+b.width/3+dx,b.y+b.height/2+dy,{steps:5})};
let h=await find("Un texte avec du"), b0=await h.evaluate(x=>x.item.bbox); await dragEl(h,0,30); await shot("ac4"); await w.mouse.up(); await W(900);
h=await find("Un texte avec du"); let b1=h&&await h.evaluate(x=>x.item.bbox); console.log(b0.map(Math.round),b1?.map(Math.round)); ok("glisser le bloc entier",!!b1&&b1[1]>b0[1]+5); ok("resté sélectionné",await sel()===1); await shot("ac5");
await w.keyboard.press("ArrowDown");await w.keyboard.press("ArrowDown");await w.keyboard.press("ArrowDown");await W(1200); h=await find("Un texte avec du"); let b2=await h.evaluate(x=>x.item.bbox); ok("flèches 3 pt",Math.abs(b2[1]-b1[1]-3)<0.6);
await cmd("undo",700); h=await find("Un texte avec du"); ok("flèches annulées en une fois",Math.abs((await h.evaluate(x=>x.item.bbox))[1]-b1[1])<0.6); await cmd("undo",700);
h=await find("Client Martin"); await h.click(); await W(400); await shot("ac6"); await w.locator('button[title="Aligner à gauche"]').last().click(); await W(900); h=await find("Client Martin"); console.log("aligné",(await h.evaluate(x=>x.item.bbox)).map(Math.round)); await cmd("undo",700);
h=await find("Société Exemple"); await h.click(); await W(300); h=await find("Client Martin"); await h.click({modifiers:["Shift"]}); await W(400); ok("sélection multiple",await sel()===2); await shot("ac7");
await w.keyboard.press("Escape"); await W(400); ok("Échap désélectionne",await sel()===0);
h=await find("Un texte avec du"); await h.dblclick(); await W(500); ok("éditeur de bloc",await w.locator("textarea.block").count()===1); await shot("ac8"); await w.keyboard.type("BONJOUR "); await w.locator("button",{hasText:"Valider"}).click(); await W(1000); ok("texte réécrit",!!await find("BONJOUR Un texte")); await shot("ac9"); await cmd("undo",700);
h=await find("À noter"); await h.click(); await W(400); const hd=await w.locator(".blk.sel .h").boundingBox(); await w.mouse.move(hd.x+5,hd.y+8); await w.mouse.down(); await w.mouse.move(hd.x-150,hd.y+8,{steps:8}); await w.mouse.up(); await W(1000); h=await find("À noter"); ok("largeur : plus de lignes",(await h.evaluate(x=>x.item.lines.length))>3); await shot("ac10"); await cmd("undo",700);
h=await find("À noter"); await h.click(); await W(300); await w.keyboard.press("Delete"); await W(900); ok("supprimer le bloc",!await find("À noter")); await cmd("undo",700);
h=await find("À noter"); await h.click({button:"right"}); await W(300); await shot("ac11"); await w.keyboard.press("Escape");
await w.keyboard.press("Escape");await W(300); ok("message périmé retiré",await w.locator(".toast.undo").count()===0);
await w.locator(".thumb").nth(1).click(); await W(900); const im=()=>w.locator('.page[data-i="1"] .im').first(); let r0=await im().evaluate(x=>x.item.bbox); await dragEl(await im().elementHandle(),60,40); await w.mouse.up(); await W(1200); let r1=await im().evaluate(x=>x.item.bbox); console.log(r0.map(Math.round),r1.map(Math.round)); ok("glisser une image",r1[0]>r0[0]+10&&r1[1]>r0[1]+10); 
const ih=await w.locator('.im.sel .h').boundingBox(); await w.mouse.move(ih.x+5,ih.y+5); await w.mouse.down(); await w.mouse.move(ih.x-120,ih.y-70,{steps:6}); await w.mouse.up(); await W(1200); let r2=await im().evaluate(x=>x.item.bbox); ok("réduire une image",r2[2]-r2[0]<r1[2]-r1[0]-20); await shot("ac12");
} catch(x){bad++;console.log("ECHEC",x.message.slice(0,400));await shot("ac-erreur")}
await end(); console.log("échecs",bad); process.exit(bad?1:0);
