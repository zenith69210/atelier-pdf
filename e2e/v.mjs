import {start} from "./lib.mjs"; const {e,w,W,shot,cmd,dlg,toasts,open,end,SP}=await start("v"+(process.argv[4]?"p":""));
await W(400);await shot("v0");await w.click(".cards button:has-text('Comparer')");await W(200);const sub=()=>w.click("#dlg button[type=submit]"),S=i=>w.locator("#dlg select").nth(i);
await sub();await W(150);console.log("vide:",await w.textContent("#dlg .err"));
await dlg({open:[SP+"/doc.pdf"]});await S(0).selectOption("file");await W(250);await dlg({open:[SP+"/v2p.pdf"]});await S(1).selectOption("file");await W(250);await shot("v1");await sub();await W(500);
await w.locator("#dlg input").fill("abc");await sub();await w.waitForFunction(()=>/différence/.test(document.querySelector("#cmp .hint")?.textContent),null,{timeout:15000});await W(500);
console.log(await w.textContent("#cmp .hint"));console.log((await w.locator(".cmplist button").allInnerTexts()).map(t=>t.replace(/\n/g," | ")));await shot("v2");
await w.click("#cmp button[title='Différence suivante']");await W(300);console.log("position",await w.textContent("#cmp header>b"));await w.locator(".cmplist button").last().click();await W(500);await shot("v3");
await w.locator(".cmpfilters label",{hasText:"Image"}).locator("input").uncheck();await W(200);console.log("après filtre",await w.locator(".cmplist button").count());await w.locator(".cmpfilters label",{hasText:"Image"}).locator("input").check();
await w.click("#cmp button[title='Zoom avant']");await W(500);const over=await w.evaluate(()=>[...document.querySelectorAll(".cmpg canvas")].length);console.log("pages dessinées",over);
await w.click("#cmp button:has-text('rapport')");await w.waitForSelector(".page canvas",{timeout:15000});await W(500);console.log("onglet:",await w.innerText(".tab.on"));await shot("v4");await cmd("select-all",100);await w.locator("#s-page").fill("2");await w.locator("#s-page").press("Enter");await W(800);await shot("v5");
await dlg({save:SP+"/co/rapport-ui"+(process.argv[4]?"p":"")+".pdf"});await cmd("save-as",900);await toasts("fin");
// onglets : identiques, puis Échap et fermeture pendant la vue
await dlg({open:[SP+"/doc.pdf"]});await cmd("open",900);await cmd("compare",300);await dlg({open:[SP+"/sg/x-rsa.pdf"]});console.log("choix",await S(0).locator("option:checked").innerText(),"/",await S(1).locator("option:checked").innerText());await S(0).selectOption({label:"doc.pdf"});await W(100);await sub();await W(100);console.log("même:",await w.textContent("#dlg .err"));
await S(1).selectOption("file");await W(250);await sub();await W(1500);console.log("signé vs doc:",await w.textContent("#cmp .hint"));await cmd("save",200);await w.keyboard.press("Escape");await W(300);console.log("fermée",await w.locator("#cmp[open]").count(),"onglets",await w.locator(".tab").count());
await end();