// Fichiers reçus du Finder ou de l'Explorateur : ouverts et convertis.
import {start} from "./lib.mjs";const {e,w,W,shot,cmd,dlg,toasts,end,SP}=await start("k"+(process.argv[4]?"p":""));import fs from "fs";const F=process.argv[2]+"/test/fixtures/office/";
const files=[...fs.readdirSync(F).filter(f=>/\.(docx|xlsx|pptx)$/.test(f)).slice(0,6).map(f=>F+f),SP+"/i1.png"];
for(const f of files){await e.evaluate(({app},f)=>app.emit("open-file",{preventDefault(){}},f),f);await W(2500)}
console.log(files.length,"envoyés, onglets :",await w.$$eval("#tabs button,#tabs [role=tab],#tabs>*",a=>[...new Set(a.map(x=>x.innerText.trim().split("\n")[0]))].filter(Boolean)));await toasts("messages");await shot("k1");
await dlg({save:SP+"/k-sortie.pdf"});await cmd("save",1500);console.log("enregistré",fs.existsSync(SP+"/k-sortie.pdf")&&fs.readFileSync(SP+"/k-sortie.pdf").subarray(0,5).toString());await end();
