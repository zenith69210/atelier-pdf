// Impression par la voie de Windows et par la fenêtre du système : l'impression est remplacée par un PDF témoin.
import {start} from "./lib.mjs";import fs from "fs";const {e,w,W,shot,cmd,toasts,open,end,SP}=await start("i2");
await e.evaluate(({app},out)=>{globalThis.__o=[];app.on("web-contents-created",(_,c)=>{c.print=(o,cb)=>{globalThis.__o.push(o);c.printToPDF({preferCSSPageSize:true,printBackground:true}).then(b=>{process.getBuiltinModule("fs").writeFileSync(out,b);cb(true,"")})}})},SP+"/i2.pdf");
await open(SP+"/x-long.pdf");const S=(l,v)=>w.locator("dialog label.f:visible",{has:w.locator("span",{hasText:new RegExp("^"+l+"$")})}).locator("select").first().selectOption(v);
await cmd("print",1500);await S("Faces","long");await S("Disposition","livret");await W(500);await w.click('dialog >> text=Réglages de l');await W(4000);console.log("fermée",await w.locator("dialog[open]").count()===0,JSON.stringify(await e.evaluate(()=>globalThis.__o)));await toasts("fin");await end();
