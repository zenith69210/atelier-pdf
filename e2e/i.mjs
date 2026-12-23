// Bouton Imprimer : la vraie fenêtre d'impression est remplacée par un témoin.
import {start} from "./lib.mjs";const {e,w,W,shot,toasts,open,end,SP}=await start("i"+(process.argv[4]?"p":""));
await e.evaluate(({app})=>{globalThis.__p=[];app.on("web-contents-created",(_x,c)=>{c.print=(o,cb)=>{globalThis.__p.push(o);cb(true,"")}})});
const line=async()=>w.$$eval("#bar button",a=>new Set(a.map(x=>x.offsetTop)).size);
await open(SP+"/x-source.pdf");await shot("i1");console.log("bouton",await w.locator('#bar button[title="Imprimer"]').count(),"lignes de la barre",await line());
await w.click('#bar button[title="Imprimer"]');await W(2500);await toasts("après");console.log("impressions lancées",await e.evaluate(()=>globalThis.__p.length));
await e.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(x=>x.isVisible()).setSize(1100,700));await W(400);console.log("à 1100 px, lignes",await line());await end();
