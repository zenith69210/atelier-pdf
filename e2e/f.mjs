import {start} from "./lib.mjs"; const {w,W,shot,cmd,dlg,toasts,P,drag,end,SP}=await start("f"+(process.argv[4]?"p":""));
await W(400);await cmd("new",500);await w.click('[data-t=field]');await W(200);const kind=async k=>{await w.selectOption("#props select",k);await W(100)};const esc=async()=>{await w.mouse.click(...await P(560,300));await W(150)};
// texte tracé puis propriétés
await drag([60,60],[260,84]);console.log("barre",await w.textContent("#props"));await w.click("#props >> text=Propriétés");await w.locator("dialog input").first().fill("Nom");await w.locator("dialog input[type=checkbox]").check();await shot("f1");await w.click("dialog button[type=submit]");await W(400);console.log("après",await w.textContent("#props .hint"));
const click=async(x,y)=>{await w.mouse.click(...await P(x,y));await W(400)};
const clear=async()=>{await w.evaluate(()=>{});await w.click('[data-t=field]');await W(200)};
await clear();await kind("checkbox");await click(60,110);await clear();await kind("radio");await click(60,150);await clear();await click(100,150);console.log("radio",await w.textContent("#props .hint"));
await clear();await kind("combo");await click(60,190);await w.fill("dialog textarea","Rouge\nVert");await w.click("dialog button[type=submit]");await W(400);console.log("boîtes",await w.locator(".fld").count());
// déplacer et supprimer
const b=await w.locator(".fld.sel").boundingBox();await w.mouse.move(b.x+30,b.y+8);await w.mouse.down();await w.mouse.move(b.x+70,b.y+48,{steps:5});await w.mouse.up();await W(500);const c=await w.locator(".fld.sel").boundingBox();console.log("déplacé",Math.round(c.x-b.x),Math.round(c.y-b.y));await shot("f2");
await w.keyboard.press("Delete");await W(400);console.log("supprimé",await w.locator(".fld").count());await cmd("undo",400);console.log("annulé",await w.locator(".fld").count());
// remplir
await w.click('[data-t=select]');await W(300);await w.locator("input.wid").first().fill("Élodie");await w.keyboard.press("Enter");await W(400);await w.locator("button.wid").nth(0).click();await W(400);await w.locator("button.wid").nth(2).click();await W(400);await w.selectOption("select.wid","Vert");await W(500);await shot("f3");
await dlg({save:SP+"/champs.pdf"});await cmd("save-as",700);await toasts("fin");await end();