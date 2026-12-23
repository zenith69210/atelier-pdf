import {start} from "./lib.mjs"; import fs from "fs"; const {e,w,W,cmd,dlg,toasts,open,end,SP}=await start("c");
await open(SP+"/form.pdf");await w.fill(".wid","Durand");await w.keyboard.press("Enter");await W(500);console.log("champ",await w.inputValue(".wid"));await cmd("undo");await W();console.log("annulé",JSON.stringify(await w.inputValue(".wid")));await cmd("redo");
await dlg({save:SP+"/form2.pdf"});await cmd("save-as",600);await toasts("ok");
// impression : le dialogue système est remplacé par une sortie PDF
if(!process.argv[4]){await cmd("print",1500);await w.click("dialog button[type=submit]");await W(2500);await toasts("impression")}await end();