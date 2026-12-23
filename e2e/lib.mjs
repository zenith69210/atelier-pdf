import { _electron } from "playwright-core"; import fs from "fs";
export async function start(tag){ const [app,SP]=process.argv.slice(2), packaged=process.argv[4]; const ud=SP+"/ud-"+tag; fs.rmSync(ud,{recursive:true,force:true});
const e=await _electron.launch({executablePath:packaged||app+"/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron",args:packaged?[]:[app],env:{...process.env,ATELIER_USERDATA:ud}});
const w=await e.firstWindow(); w.setDefaultTimeout(5000); w.on("console",m=>console.log("CONSOLE",m.type(),m.text())); w.on("pageerror",x=>console.log("PAGEERR",x.message));
const W=(t=350)=>w.waitForTimeout(t), shot=n=>w.screenshot({path:`${SP}/${n}.png`,scale:"css"});
const cmd=async(c,t)=>{await e.evaluate(({BrowserWindow},c)=>BrowserWindow.getAllWindows()[0].webContents.send("command",c),c);await W(t)};
const dlg=o=>e.evaluate(({dialog},o)=>{if(o.open)dialog.showOpenDialog=async()=>({canceled:false,filePaths:o.open});if(o.save)dialog.showSaveDialog=async()=>({canceled:false,filePath:o.save});if("msg" in o)dialog.showMessageBox=async()=>({response:o.msg})},o);
const toasts=async l=>console.log(l,await w.$$eval(".toast span",a=>a.map(x=>x.textContent)));
const P=async(x,y)=>{const b=await w.locator(".page").first().boundingBox();return[b.x+x*b.width/612,b.y+y*b.width/612]};
const drag=async(a,b)=>{const p=await P(...a),q=await P(...b);await w.mouse.move(...p);await w.mouse.down();await w.mouse.move((p[0]+q[0])/2,(p[1]+q[1])/2,{steps:4});await w.mouse.move(...q,{steps:4});await w.mouse.up();await W()};
const open=async f=>{await W(400);await dlg({open:[f]});await w.click(".cards button");await w.waitForSelector(".page canvas");await W(300)};
const end=async()=>{await dlg({msg:1});await cmd("quit",100).catch(()=>{});await new Promise(r=>setTimeout(r,800));console.log("fermeture propre",e.windows().length===0);await e.close().catch(()=>{})};
return{e,w,W,shot,cmd,dlg,toasts,P,drag,open,end,SP}}