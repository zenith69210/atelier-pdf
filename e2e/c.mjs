import {start} from "./lib.mjs"; import fs from "fs"; const {e,w,W,cmd,dlg,toasts,open,end,SP}=await start("c");
await open(SP+"/form.pdf");await w.fill(".wid","Durand");await w.keyboard.press("Enter");await W(500);console.log("champ",await w.inputValue(".wid"));await cmd("undo");await W();console.log("annulé",JSON.stringify(await w.inputValue(".wid")));await cmd("redo");
await dlg({save:SP+"/form2.pdf"});await cmd("save-as",600);await toasts("ok");
// impression : le dialogue système est remplacé par une sortie PDF
await e.evaluate(({app},out)=>{app.on("web-contents-created",(_,c)=>{c.print=(o,cb)=>c.printToPDF({}).then(b=>{process.getBuiltinModule("fs").writeFileSync(out,b);cb(true)})})},SP+"/print.pdf");
await cmd("print",2500);await toasts("impression");console.log("impression",fs.existsSync(SP+"/print.pdf")&&fs.statSync(SP+"/print.pdf").size);await end();