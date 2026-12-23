// Clic droit « Convertir en PDF » pendant que l'application est ouverte, puis photos d'iPhone. Argument 4 obligatoire : application empaquetée.
import {start} from "./lib.mjs";import fs from "fs";import path from "path";import {spawn} from "child_process";const {e,w,W,end,SP}=await start("d");
const app=process.argv[2],exe=process.argv[4],D=path.join(SP,"direct é"),win32=process.platform==="win32";fs.rmSync(D,{recursive:true,force:true});fs.mkdirSync(D);
for(const f of ["office/rapport.docx","photos/debout.jpg","photos/debout.heic"])fs.copyFileSync(path.join(app,"test/fixtures",f),path.join(D,path.basename(f)));fs.writeFileSync(path.join(D,"x.zip"),"x");
const check=(n,ok,x="")=>{console.log(ok?"ok":"ÉCHEC",n,x);if(!ok)process.exitCode=1};
await e.evaluate(({dialog,shell})=>{globalThis.__d=[];globalThis.__s=[];dialog.showMessageBox=async(...a)=>{globalThis.__d.push(a.at(-1).detail);return{response:0}};shell.showItemInFolder=f=>globalThis.__s.push(f)});
const direct=async(names,wait)=>{spawn(exe,["--convertir",...names.map(n=>path.join(D,n))],{env:{...process.env,ATELIER_USERDATA:SP+"/ud-d"},stdio:"ignore"});for(let i=0;i<80&&!await wait();i++)await W(250)};
const has=n=>fs.existsSync(path.join(D,n)),msgs=()=>e.evaluate(()=>globalThis.__d);
await direct(["rapport.docx","debout.jpg","x.zip","absent.docx"],async()=>(await msgs()).length);
check("Word et photo convertis à côté",has("rapport.pdf")&&has("debout.pdf"));const m=await msgs();check("erreurs dites une seule fois",m.length===1&&/x\.zip/.test(m[0])&&/absent\.docx/.test(m[0]),JSON.stringify(m));
check("résultat montré",(await e.evaluate(()=>globalThis.__s)).length===1);check("aucun onglet ouvert, fenêtre toujours là",!(await w.innerText("#tabs")).includes("rapport")&&e.windows().length===1);
await e.evaluate(({app},f)=>app.emit("open-file",{preventDefault(){}},f),path.join(D,"debout.heic"));
let ok=false,t="";for(let i=0;i<80&&!ok&&!t.includes("HEIF");i++){await W(250);ok=(await w.innerText("#tabs")).includes("debout.pdf");t=(await w.$$eval(".toast span",a=>a.map(x=>x.textContent))).join(" ")||t}
check("photo d'iPhone",ok||(win32&&t.includes("Microsoft Store")),ok?"ouverte":t);if(ok){await W(800);const b=await w.locator(".page").first().boundingBox();check("photo droite",b.width>b.height);await w.screenshot({path:SP+"/d1.png",scale:"css"})}
await end();
