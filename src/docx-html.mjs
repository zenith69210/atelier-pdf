// Word (.docx) → pages HTML prêtes à imprimer. Aucun code du document n'est exécuté : seul du texte échappé est produit.
import { xml, rels, esc, num, color, image, theme, dmlColor, rgba, chart, fontStack, lineOf, FACES } from "./ooxml.mjs";

const tw = (v, d = 0) => num(v, d * 20) / 20, emu = (v) => num(v) / 12700, on = (n) => !!n && !["0", "false", "off", "none"].includes(n.a.val), r1 = (v) => Math.round(v * 100) / 100;
const HL = { yellow: "#ffff00", green: "#00ff00", cyan: "#00ffff", magenta: "#ff00ff", blue: "#0000ff", red: "#ff0000", darkBlue: "#000080", darkCyan: "#008080", darkGreen: "#008000", darkMagenta: "#800080", darkRed: "#800000", darkYellow: "#808000", darkGray: "#808080", lightGray: "#c0c0c0", black: "#000000", white: "#ffffff" };
const SYM = { "\uf0b7": "•", "\uf0a7": "▪", "\uf0d8": "➢", "\uf0fc": "✓", "\uf0a8": "❑", "\uf076": "❖", "\uf0e0": "→", "\uf06c": "●", "\uf06e": "■", "\uf0fe": "☑", "\uf06f": "☐", "\uf071": "❑", "\uf0de": "⇒", "\uf0f0": "➪" };
const sym = (s) => s.replace(/[\uf000-\uf0ff]/g, (c) => SYM[c] || "•");
const roman = (n) => { let s = ""; for (const [v, t] of [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]]) while (n >= v) { s += t; n -= v; } return s; };
const letter = (n) => (n < 1 ? "" : String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.ceil(n / 26)));
const FMT = { decimal: String, decimalZero: (n) => String(n).padStart(2, "0"), lowerLetter: letter, upperLetter: (n) => letter(n).toUpperCase(), lowerRoman: roman, upperRoman: (n) => roman(n).toUpperCase(), ordinal: (n) => n + (n === 1 ? "er" : "e"), none: () => "" };

export function docx(zip) {
  const main = Object.values(rels(zip, "")).find((r) => r.type === "officeDocument")?.target || "word/document.xml", R = rels(zip, main), warn = {}, byType = (t) => Object.values(R).find((r) => r.type === t)?.target;
  const th = theme(zip.text(byType("theme") || "word/theme/theme1.xml")), st = xml(zip.text(byType("styles") || "word/styles.xml")), nx = xml(zip.text(byType("numbering") || "word/numbering.xml")), set = xml(zip.text(byType("settings") || "word/settings.xml"));
  const doc = xml(zip.text(main)), body = doc.find("body"); if (!body) throw new Error("document vide");
  const modern = [...set.walk("compatSetting")].some((c) => c.a.name === "compatibilityMode" && +c.a.val >= 15), dfTab = tw(set.find("defaultTabStop")?.a.val, 35.4) || 35.4, evenOdd = on(set.find("evenAndOddHeaders"));

  // ---- styles
  const styles = new Map(), def = {}; for (const s of st.walk("style")) { styles.set(s.a.styleId, s); if (["1", "true"].includes(s.a.default)) def[s.a.type] = s.a.styleId; }
  const chain = (id) => { const o = []; for (let s = styles.get(id), n = 0; s && n < 20; s = styles.get(s.val("basedOn")), n++) o.unshift(s); return o; };
  const pickFont = (f) => { if (!f) return null; const t = f.a.asciiTheme || f.a.hAnsiTheme; return t ? (t.startsWith("major") ? th.major : th.minor) : f.a.ascii || f.a.hAnsi; };
  const themed = (n, attr = "val", t = "themeColor") => { if (!n) return null; const key = n.a[t], v = n.a[attr]; if (key) { const map = { text1: "dk1", dark1: "dk1", background1: "lt1", light1: "lt1", text2: "dk2", dark2: "dk2", background2: "lt2", light2: "lt2", hyperlink: "hlink", followedHyperlink: "folHlink" }; if (color(v)) return color(v); return th.colors[map[key] || key] || null; } return color(v); };
  function rp(n, base = {}) {
    const o = { ...base }; if (!n) return o;
    for (const k of n.c) switch (k.n) {
      case "b": o.b = on(k); break; case "i": o.i = on(k); break; case "u": o.u = k.a.val && k.a.val !== "none" ? k.a.val : null; break;
      case "strike": case "dstrike": o.s = on(k); break; case "caps": o.caps = on(k); break; case "smallCaps": o.sc = on(k); break; case "vanish": o.hide = on(k); break;
      case "color": o.c = k.a.val === "auto" ? null : themed(k); break; case "sz": o.z = num(k.a.val, 20) / 2; break; case "rFonts": o.f = pickFont(k) || o.f; break;
      case "highlight": o.h = HL[k.a.val] || null; break; case "shd": o.h = themed(k, "fill", "themeFill") || o.h; break; case "vertAlign": o.v = k.a.val; break; case "spacing": o.sp = tw(k.a.val); break; case "position": o.pos = num(k.a.val) / 2; break;
    }
    return o;
  }
  const BR = ["top", "left", "bottom", "right", "insideH", "insideV", "between"];
  const bord = (n) => { if (!n) return null; if (["nil", "none"].includes(n.a.val)) return { none: 1 }; const s = { double: "double", dotted: "dotted", dashed: "dashed", dashSmallGap: "dashed", dotDash: "dashed" }[n.a.val] || "solid"; return { w: Math.max(0.25, num(n.a.sz, 4) / 8) * (s === "double" ? 3 : 1), s, c: themed(n, "color") || "#000000", sp: num(n.a.space) }; };
  const borders = (n, o = {}) => { o = { ...o }; for (const k of n?.c || []) { const name = { start: "left", end: "right" }[k.n] || k.n; if (BR.includes(name)) o[name] = bord(k); } return o; };
  const css = (b) => (b && !b.none ? `${r1(b.w)}pt ${b.s} ${b.c}` : "none");
  function pp(n, base = {}) {
    const o = { ...base, ind: { ...base.ind }, sp: { ...base.sp } }; if (!n) return o;
    for (const k of n.c) switch (k.n) {
      case "jc": o.jc = { center: "center", right: "right", end: "right", both: "justify", distribute: "justify", left: "left", start: "left" }[k.a.val] || o.jc; break;
      case "ind": { const l = k.a.left ?? k.a.start, r = k.a.right ?? k.a.end; if (l !== undefined) o.ind.l = tw(l); if (r !== undefined) o.ind.r = tw(r); if (k.a.hanging !== undefined) o.ind.f = -tw(k.a.hanging); else if (k.a.firstLine !== undefined) o.ind.f = tw(k.a.firstLine); break; }
      case "spacing": if (k.a.before !== undefined) o.sp.b = tw(k.a.before); if (k.a.after !== undefined) o.sp.a = tw(k.a.after); if (["1", "true"].includes(k.a.beforeAutospacing)) o.sp.b = 14; if (["1", "true"].includes(k.a.afterAutospacing)) o.sp.a = 14; if (k.a.line !== undefined) { o.sp.l = num(k.a.line); o.sp.rule = k.a.lineRule || "auto"; } break;
      case "pageBreakBefore": o.pb = on(k); break; case "keepNext": o.kn = on(k); break; case "keepLines": o.kl = on(k); break; case "contextualSpacing": o.ctx = on(k); break; case "shd": o.shd = themed(k, "fill", "themeFill"); break; case "pBdr": o.bd = borders(k, o.bd); break; case "outlineLvl": o.lvl = num(k.a.val, 9); break; case "bidi": o.rtl = on(k); break;
      case "numPr": { const id = k.val("numId"), l = k.val("ilvl"); o.num = { id: id ?? o.num?.id, l: l != null ? +l : o.num?.l }; break; }
      case "tabs": o.tabs = [...(o.tabs || []).filter((t) => !k.c.some((q) => tw(q.a.pos) === t.x)), ...k.c.filter((q) => q.a.val !== "clear" && q.a.val !== "bar").map((q) => ({ x: tw(q.a.pos), t: { end: "right", num: "left", start: "left" }[q.a.val] || q.a.val, d: q.a.leader }))].sort((a, b) => a.x - b.x); break;
    }
    return o;
  }
  const dr = rp(st.find("rPrDefault")?.get("rPr"), { z: 10, f: "Times New Roman" }), dp = pp(st.find("pPrDefault")?.get("pPr"));

  // ---- listes numérotées
  const abs = new Map(), nums = new Map(), counters = new Map(), started = new Set();
  for (const a of nx.walk("abstractNum")) abs.set(a.a.abstractNumId, Object.fromEntries(a.all("lvl").map((l) => [+l.a.ilvl, l])));
  for (const n of nx.walk("num")) { const over = {}; for (const o of n.all("lvlOverride")) over[+o.a.ilvl] = { start: o.val("startOverride"), lvl: o.get("lvl") }; nums.set(n.a.numId, { abs: n.val("abstractNumId"), over }); }
  const lvlOf = (q) => { const n = nums.get(q?.id); return n ? n.over[q.l || 0]?.lvl || abs.get(n.abs)?.[q.l || 0] : null; };
  function label(q) {
    const n = nums.get(q.id), l = q.l || 0, lv = lvlOf(q); if (!lv) return null;
    const c = counters.get(n.abs) || []; counters.set(n.abs, c);
    if (n.over[l]?.start != null && !started.has(q.id + "/" + l)) { started.add(q.id + "/" + l); c[l] = +n.over[l].start - 1; }
    const start = (i) => num((n.over[i]?.lvl || abs.get(n.abs)?.[i])?.val("start"), 1);
    c[l] = (c[l] ?? start(l) - 1) + 1; c.length = l + 1; for (let i = 0; i < l; i++) c[i] ??= start(i);
    if (lv.val("numFmt") === "bullet") return { t: sym(lv.val("lvlText") || "•") === "o" ? "○" : sym(lv.val("lvlText") || "•"), lv, bullet: 1 };
    const legal = on(lv.get("isLgl"));
    return { t: (lv.val("lvlText") || "").replace(/%(\d)/g, (_, d) => (FMT[legal && +d - 1 < l ? "decimal" : (n.over[d - 1]?.lvl || abs.get(n.abs)?.[d - 1])?.val("numFmt")] || String)(c[d - 1] ?? 1)), lv };
  }

  // ---- texte
  const notes = []; let shapes = 0;
  const runCss = (o, z0) => { const z = o.z * (o.v === "superscript" || o.v === "subscript" ? 0.65 : 1); return `font-family:${fontStack(o.f)};font-size:${r1(z)}pt${o.b ? ";font-weight:bold" : ""}${o.i ? ";font-style:italic" : ""}${o.c ? ";color:" + o.c : ""}${o.u || o.s ? `;text-decoration:${[o.u && "underline", o.s && "line-through"].filter(Boolean).join(" ")}${o.u === "double" ? " double" : o.u === "dotted" ? " dotted" : o.u === "wave" ? " wavy" : ""}` : ""}${o.h ? ";background:" + o.h : ""}${o.caps ? ";text-transform:uppercase" : ""}${o.sc ? ";font-variant:small-caps" : ""}${o.v === "superscript" ? ";vertical-align:super;line-height:0" : o.v === "subscript" ? ";vertical-align:sub;line-height:0" : o.pos ? `;position:relative;top:${-o.pos}pt` : ""}${o.sp ? `;letter-spacing:${o.sp}pt` : ""}`; };
  /** Contenu d'un paragraphe ; `cx` : contexte (relations, largeur de page, style de tableau). */
  function inline(nodes, base, cx) {
    let out = "", last = null; const close = () => { if (last !== null) out += "</span>"; last = null; }, put = (o, s) => { const c = runCss(o); if (c !== last) { close(); out += `<span style="${c}">`; last = c; } out += s; }, raw = (s) => { close(); out += s; };
    const fld = cx.fld || (cx.fld = []);
    const run = (r, extra) => {
      const rs = r.get("rPr"), sid = rs?.val("rStyle"); let o = { ...base }; if (sid) for (const s of chain(sid)) o = rp(s.get("rPr"), o); o = rp(rs, o); if (extra) o = { ...o, ...extra };
      for (const k of r.c) {
        const f = fld.at(-1);
        if (k.n === "fldChar") { const t = k.a.fldCharType; if (t === "begin") fld.push({ code: "", show: 0 }); else if (t === "separate" && f) { f.show = 1; const c = f.code.trim().split(/\s+/)[0]?.toUpperCase(); if (cx.hf && (c === "PAGE" || c === "NUMPAGES" || c === "SECTIONPAGES")) { put(o, `<i class="${c === "PAGE" ? "fp" : c === "NUMPAGES" ? "fn" : "fs"}"></i>`); f.skip = 1; } } else if (t === "end") { const e = fld.pop(); if (e && !e.show && cx.hf) { const c = e.code.trim().split(/\s+/)[0]?.toUpperCase(); if (c === "PAGE" || c === "NUMPAGES") put(o, `<i class="${c === "PAGE" ? "fp" : "fn"}"></i>`); } } continue; }
        if (k.n === "instrText") { if (f) f.code += k.t; continue; }
        if (fld.some((q) => q.skip || !q.show) || o.hide) continue;
        switch (k.n) {
          case "t": put(o, esc(/symbol|wingdings/i.test(o.f || "") ? sym(k.t) : k.t).replace(/ {2,}/g, (s) => "\u00a0".repeat(s.length - 1) + " ")); break;
          case "tab": raw(`<span class="tb"></span>`); break; case "ptab": raw(`<span class="tb" data-p="${k.a.alignment === "center" ? "center" : k.a.alignment === "left" ? "left" : "right"}"></span>`); break;
          case "cr": put(o, "<br>"); break; case "br": if (k.a.type === "page") raw("\u0002"); else if (k.a.type === "column") raw("\u0003"); else put(o, "<br>"); break;
          case "noBreakHyphen": put(o, "\u2011"); break; case "softHyphen": put(o, "&shy;"); break; case "sym": put({ ...o, f: "Arial" }, esc(sym(String.fromCharCode(parseInt(k.a.char, 16) | 0xf000)))); break;
          case "footnoteReference": case "endnoteReference": if (k.a.id) { notes.push([k.n === "footnoteReference" ? "footnotes" : "endnotes", k.a.id]); put({ ...o, v: "superscript" }, String(notes.length)); } break;
          case "footnoteRef": case "endnoteRef": put({ ...o, v: "superscript" }, String(cx.note || "")); break;
          case "drawing": raw(drawing(k, cx)); break; case "pict": case "object": raw(pict(k, cx)); break;
          case "AlternateContent": { const c = k.get("Choice") || k.get("Fallback"); for (const d of c?.c || []) raw(d.n === "drawing" ? drawing(d, cx) : d.n === "pict" ? pict(d, cx) : ""); break; }
        }
      }
    };
    const go = (ns, extra) => { for (const n of ns) switch (n.n) {
      case "r": run(n, extra); break; case "ins": case "smartTag": case "moveTo": case "customXml": go(n.c, extra); break; case "sdt": go(n.get("sdtContent")?.c || [], extra); break;
      case "hyperlink": { const t = cx.rel[n.a["r:id"]], u = t?.ext && /^(https?|mailto):/i.test(t.target) ? t.target : null; if (u) raw(`<a href="${esc(u)}">`); go(n.c, extra); if (u) raw("</a>"); break; }
      case "fldSimple": { const c = (n.a.instr || "").trim().split(/\s+/)[0]?.toUpperCase(); if (cx.hf && (c === "PAGE" || c === "NUMPAGES")) put(base, `<i class="${c === "PAGE" ? "fp" : "fn"}"></i>`); else go(n.c, extra); break; }
      case "oMath": case "oMathPara": put({ ...base, f: "Cambria", i: true }, esc(n.text())); break;
    } };
    go(nodes); close(); return out;
  }

  // ---- images, zones de texte, graphiques
  function box(sp, w, h, cx) {
    const pr = sp.get("spPr"), fill = pr?.get("solidFill") ? dmlColor(pr.get("solidFill"), th) : pr?.get("noFill") ? null : dmlColor(sp.get("style/fillRef"), th), ln = pr?.get("ln"), lc = ln ? (ln.get("noFill") ? null : dmlColor(ln.get("solidFill"), th)) : dmlColor(sp.get("style/lnRef"), th), geom = pr?.get("prstGeom")?.a.prst, bp = sp.get("bodyPr"), tx = sp.get("txbx/txbxContent"), i = (k, d) => (bp?.a[k] !== undefined ? emu(bp.a[k]) : d);
    if (/line|connector/i.test(geom || "")) { const c = lc || { c: "#000000", a: 1 }; return `<svg style="width:${r1(Math.max(w, 1))}pt;height:${r1(Math.max(h, 1))}pt;overflow:visible" viewBox="0 0 ${Math.max(w, 1)} ${Math.max(h, 1)}"><path d="M0 ${pr.get("xfrm")?.a.flipV === "1" ? h : 0}L${w} ${pr.get("xfrm")?.a.flipV === "1" ? 0 : h}" stroke="${c.c}" stroke-width="${ln?.a.w ? emu(ln.a.w) : 0.75}"/></svg>`; }
    const an = { ctr: "center", b: "flex-end" }[bp?.a.anchor] || "flex-start";
    return `<div style="box-sizing:border-box;width:${r1(w)}pt;min-height:${r1(h)}pt;display:flex;flex-direction:column;justify-content:${an};background:${rgba(fill)};border:${lc ? `${r1(ln?.a.w ? emu(ln.a.w) : 0.75)}pt solid ${rgba(lc)}` : "none"};border-radius:${/ellipse/.test(geom) ? "50%" : /round/i.test(geom || "") ? "8pt" : 0};padding:${i("tIns", 3.6)}pt ${i("rIns", 7.2)}pt ${i("bIns", 3.6)}pt ${i("lIns", 7.2)}pt;text-indent:0;white-space:normal"><div>${tx ? blocks(tx.c, { ...cx, tbl: null, fld: [], color: lc && fill ? dmlColor(sp.get("style/fontRef"), th)?.c : null }) : ""}</div></div>`;
  }
  function graphic(d, w, h, cx) {
    const g = d.find("graphicData"); if (!g) return ""; const k = g.c[0]; if (!k) return "";
    if (k.n === "pic") return img(k, w, h, cx); if (k.n === "wsp") return box(k, w, h, cx);
    if (k.n === "chart") { const t = cx.rel[k.a["r:id"]]; return t ? chart(zip.text(t.target), r1(w), r1(h), th) : ""; }
    if (k.n === "wgp" || k.n === "wpc") { const x = k.get("grpSpPr/xfrm"), co = x?.get("chOff")?.a || {}, ce = x?.get("chExt")?.a || {}, sx = w / (emu(ce.cx) || w), sy = h / (emu(ce.cy) || h); return `<div style="position:relative;width:${r1(w)}pt;height:${r1(h)}pt">${k.c.filter((q) => q.n === "wsp" || q.n === "pic").map((q) => { const f = q.get("spPr/xfrm"), o = f?.get("off")?.a || {}, e = f?.get("ext")?.a || {}, W = emu(e.cx) * sx, H = emu(e.cy) * sy; return `<div style="position:absolute;left:${r1((emu(o.x) - emu(co.x)) * sx)}pt;top:${r1((emu(o.y) - emu(co.y)) * sy)}pt">${q.n === "pic" ? img(q, W, H, cx) : box(q, W, H, cx)}</div>`; }).join("")}</div>`; }
    warn.objects = (warn.objects || 0) + 1; return "";
  }
  function img(p, w, h, cx) {
    const b = p.find("blip"), t = cx.rel[b?.a["r:embed"]], u = t && !t.ext && image(zip, t.target, warn); if (!u) return "";
    const c = p.find("srcRect")?.a || {}, [l, tp, r, bt] = ["l", "t", "r", "b"].map((k) => num(c[k]) / 100000), rot = num(p.get("spPr/xfrm")?.a.rot) / 60000, W = w / (1 - l - r || 1), H = h / (1 - tp - bt || 1);
    return `<span style="display:inline-block;overflow:hidden;width:${r1(w)}pt;height:${r1(h)}pt${rot ? `;transform:rotate(${rot}deg)` : ""}"><img src="${u}" style="display:block;width:${r1(W)}pt;height:${r1(H)}pt;margin-left:${r1(-l * W)}pt;margin-top:${r1(-tp * H)}pt"></span>`;
  }
  function drawing(d, cx) {
    const a = d.get("inline") || d.get("anchor"); if (!a) return ""; if (++shapes > 5000) return "";
    const e = a.get("extent")?.a || {}, w = emu(e.cx), h = emu(e.cy), inner = graphic(a, w, h, cx); if (!inner) return "";
    if (a.n === "inline") return `<span style="display:inline-block;vertical-align:bottom;text-indent:0">${inner}</span>`;
    return anchor(inner, a, w, h, cx);
  }
  function anchor(inner, a, w, h, cx) {
    const H = a.get("positionH"), V = a.get("positionV"), pg = cx.page, full = pg.w - pg.m[1] - pg.m[3], rel = H?.a.relativeFrom, hx = H?.get("align")?.text(), ref = rel === "page" ? [-pg.m[3], pg.w] : rel === "leftMargin" ? [-pg.m[3], pg.m[3]] : rel === "rightMargin" ? [full, pg.m[1]] : [0, full], x = hx ? ref[0] + (hx === "center" ? (ref[1] - w) / 2 : hx === "right" || hx === "outside" ? ref[1] - w : 0) : ref[0] + emu(H?.get("posOffset")?.text());
    const wrap = a.c.find((k) => /^wrap/.test(k.n))?.n, d = (k) => emu(a.a[k]);
    if (wrap === "wrapTopAndBottom" && !cx.hf) return `<span style="display:block;text-indent:0;margin-left:${r1(x)}pt;margin-bottom:${r1(d("distB"))}pt">${inner}</span>`;
    if (wrap && !/None|TopAndBottom/.test(wrap) && !cx.hf) { const right = x + w / 2 > full / 2; return `<span style="float:${right ? "right" : "left"};text-indent:0;margin:0 ${right ? r1(Math.max(0, full - x - w)) : r1(d("distR") || 9)}pt ${r1(d("distB"))}pt ${right ? r1(d("distL") || 9) : r1(Math.max(0, x))}pt">${inner}</span>`; }
    const vr = V?.a.relativeFrom, va = V?.get("align")?.text(), pageRel = vr === "page" || vr === "margin" || vr === "topMargin" || vr === "bottomMargin", vh = pg.h, y = va ? (vr === "margin" ? pg.m[0] : 0) + (va === "center" ? ((vr === "margin" ? vh - pg.m[0] - pg.m[2] : vh) - h) / 2 : va === "bottom" ? (vr === "margin" ? vh - pg.m[0] - pg.m[2] : vh) - h : 0) : emu(V?.get("posOffset")?.text()) + (vr === "margin" ? pg.m[0] : vr === "bottomMargin" ? vh - pg.m[2] : 0);
    return `<span class="an"${pageRel ? ` data-y="${r1(y)}"` : ""} data-x="${r1(x)}" style="position:absolute;text-indent:0;left:${r1(x)}pt;top:${pageRel ? 0 : r1(y)}pt;z-index:${a.a.behindDoc === "1" || a.a.behindDoc === "true" ? -1 : 1};width:${r1(w)}pt">${inner}</span>`;
  }
  /** Anciens dessins VML : images et filigranes de texte. */
  function pict(p, cx) {
    const im = p.find("imagedata"), s = [...p.walk("shape")][0], css2 = Object.fromEntries((s?.a.style || "").split(";").map((x) => x.split(":").map((y) => y.trim()))), u = (v) => { const m = /^(-?[\d.]+)(pt|in|cm|mm|px)?$/.exec(v || ""); return m ? +m[1] * ({ in: 72, cm: 28.35, mm: 2.835, px: 0.75 }[m[2]] || 1) : 0; }, w = u(css2.width), h = u(css2.height);
    const tp = p.find("textpath"); if (tp && s) return `<span class="an" data-c="1" style="position:absolute;z-index:-1;text-indent:0;width:${r1(w)}pt;height:${r1(h)}pt;transform:rotate(${num(css2.rotation)}deg)"><svg style="width:100%;height:100%;overflow:visible" viewBox="0 0 ${r1(w)} ${r1(h)}"><text x="0" y="${r1(h * 0.8)}" textLength="${r1(w)}" lengthAdjust="spacingAndGlyphs" font-size="${r1(h)}" font-family="Arial" fill="${color((s.a.fillcolor || "").replace("#", "").slice(0, 6)) || "#c0c0c0"}" fill-opacity="${num(p.find("fill")?.a.opacity, 0.5)}">${esc(tp.a.string || "")}</text></svg></span>`;
    if (!im) { const t = p.find("txbxContent"); return t ? `<span style="display:block;text-indent:0">${blocks(t.c, { ...cx, tbl: null, fld: [] })}</span>` : ""; }
    const t = cx.rel[im.a["r:id"]], src = t && !t.ext && image(zip, t.target, warn); return src ? `<img src="${src}" style="width:${r1(w) || 100}pt${h ? `;height:${r1(h)}pt` : ""};vertical-align:bottom">` : "";
  }

  // ---- paragraphes et tableaux
  function para(p, cx, prev, next) {
    const own = p.get("pPr"), id = own?.val("pStyle") || def.paragraph, ch = chain(id); let P = pp(null, dp || {}), O = { ...dr }; if (cx.tbl) { P = pp(cx.tbl.p, P); for (const x of cx.tbl.pp || []) P = pp(x, P); O = { ...O, ...cx.tbl.r }; } if (cx.color) O.c = cx.color;
    const stNum = ch.reduce((q, s) => pp(s.get("pPr"), { num: q }).num, null); const onum = own?.get("numPr"), q = onum ? { id: onum.val("numId") ?? stNum?.id, l: +(onum.val("ilvl") ?? stNum?.l ?? 0) } : stNum?.id ? { ...stNum, l: stNum.l ?? Math.max(0, Object.entries(abs.get(nums.get(stNum.id)?.abs) || {}).findIndex(([, l]) => l.val("pStyle") === id)) } : null;
    const lab = q?.id && q.id !== "0" ? label(q) : null;
    for (const s of ch) { if (lab && pp(s.get("pPr")).num) P = pp(lab.lv.get("pPr"), P); P = pp(s.get("pPr"), P); O = rp(s.get("rPr"), O); if (cx.tbl?.r?.c && !s.get("rPr/color") && s === ch[0]) O.c = cx.tbl.r.c; }
    if (lab && onum) P = pp(lab.lv.get("pPr"), P); P = pp(own, P);
    const inner = inline(p.c.filter((k) => k.n !== "pPr"), O, cx), mark = rp(own?.get("rPr"), O), first = P.ind.f || 0, left = P.ind.l || 0, z = /style="font-family/.test(inner) ? null : mark;
    const lh = P.sp.rule === "exact" ? `${P.sp.l / 20}pt` : P.sp.rule === "atLeast" ? `max(${P.sp.l / 20}pt,${lineOf(O.f)}em)` : String(r1(((P.sp.l || 240) / 240) * lineOf(O.f)));
    const same = (o) => o && o.n === "p" && (o.get("pPr")?.val("pStyle") || def.paragraph) === id, before = (P.ctx && same(prev) ? 0 : P.sp.b || 0) , after = P.ctx && same(next) ? 0 : P.sp.a || 0;
    let lb = ""; if (lab) { const lo = rp(lab.lv.get("rPr"), { ...mark, u: null, s: null }); if (lab.bullet) { lo.f = "Arial"; lo.b = false; } const suff = lab.lv.val("suff"); lb = `<span class="lb" style="${runCss(lo)}${suff ? "" : `;min-width:${r1(first < 0 ? -first : 0)}pt`}">${esc(lab.t)}${suff === "nothing" ? "" : first < 0 && !suff ? "" : "\u00a0"}</span>`; }
    const b = P.bd || {}, sameB = (o) => o?.n === "p" && o.get("pPr")?.get("pBdr") && !b.between, tag = P.lvl <= 5 && !cx.tbl && !cx.hf && inner ? "h" + (P.lvl + 1) : "div", stops = [...(P.tabs || [])]; if (first < 0 && left > 0) stops.push({ x: left, t: "left" });
    const style = (top, bot) => `margin:${r1(top)}pt ${r1(P.ind.r || 0)}pt ${r1(bot)}pt ${r1(left)}pt;text-indent:${r1(first)}pt;text-align:${P.jc || "left"};line-height:${lh};font-size:${r1((z || mark).z)}pt;font-family:${fontStack((z || mark).f)}${P.shd ? ";background:" + P.shd : ""}${b.top && !(sameB(prev)) ? `;border-top:${css(b.top)};padding-top:${b.top.sp || 0}pt` : ""}${b.bottom && !sameB(next) ? `;border-bottom:${css(b.bottom)};padding-bottom:${b.bottom.sp || 0}pt` : ""}${b.left ? `;border-left:${css(b.left)};padding-left:${b.left.sp || 0}pt` : ""}${b.right ? `;border-right:${css(b.right)};padding-right:${b.right.sp || 0}pt` : ""}${P.kn ? ";break-after:avoid" : ""}${P.kl ? ";break-inside:avoid" : ""}${P.rtl ? ";direction:rtl" : ""}`;
    const div = (s, top, bot) => `<${tag} class="p"${s.includes('class="tb"') ? ` data-t="${esc(JSON.stringify(stops))}" data-l="${left}"` : ""} style="${style(top, bot)}">${s || "<br>"}</${tag}>`;
    // Sauts de page ou de colonne placés au milieu du texte.
    const bits = inner.split(/([\u0002\u0003])/), has = (s) => /[^\s]/.test(s.replace(/<(?!img|svg|i |br)[^>]*>/g, "")); let html = P.pb && !cx.tbl && !cx.hf ? '<div class="pb"></div>' : "";
    if (bits.length === 1) return { html: html + div(lb + inner, before, after), sect: own?.get("sectPr") };
    bits.forEach((s, i) => { if (s === "\u0002") html += '<div class="pb"></div>'; else if (s === "\u0003") html += '<div class="cb"></div>'; else if (has(s)) html += div((i ? "" : lb) + s, i ? 0 : before, i === bits.length - 1 ? after : 0); });
    return { html, sect: own?.get("sectPr") };
  }
  function table(t, cx) {
    const pr = t.get("tblPr"), id = pr?.val("tblStyle") || def.table, ch = chain(id), look = pr?.get("tblLook")?.a || {}, L = (k, bit) => (look[k] !== undefined ? ["1", "true"].includes(look[k]) : !!(parseInt(look.val || "04A0", 16) & bit));
    let bd = {}, mar = { left: 5.4, right: 5.4, top: 0, bottom: 0 }, base = { p: null, pp: [], r: {} }; const cond = {}, margins = (n) => { for (const k of n?.c || []) mar[{ start: "left", end: "right" }[k.n] || k.n] = tw(k.a.w); };
    for (const s of ch) { bd = borders(s.get("tblPr/tblBorders"), bd); margins(s.get("tblPr/tblCellMar")); if (s.get("pPr")) base.pp.push(s.get("pPr")); base.r = rp(s.get("rPr"), base.r); for (const c of s.all("tblStylePr")) (cond[c.a.type] ??= []).push(c); if (s.get("tcPr/shd")) base.shd = themed(s.get("tcPr/shd"), "fill", "themeFill"); }
    bd = borders(pr?.get("tblBorders"), bd); margins(pr?.get("tblCellMar"));
    const rows = t.c.flatMap((k) => (k.n === "tr" ? [k] : k.n === "sdt" ? k.get("sdtContent")?.all("tr") || [] : k.n === "ins" ? k.all("tr") : [])).filter((r) => !r.get("trPr/del")), grid = (t.get("tblGrid")?.all("gridCol") || []).map((g) => tw(g.a.w)), cells = [];
    rows.forEach((r, j) => { let x = num(r.val("trPr/gridBefore")); cells[j] = []; for (const c of r.c.flatMap((k) => (k.n === "tc" ? [k] : k.n === "sdt" ? k.get("sdtContent")?.all("tc") || [] : []))) { const q = c.get("tcPr"), span = Math.max(1, num(q?.val("gridSpan"), 1)), vm = q?.get("vMerge"); cells[j].push({ c, q, x, span, cont: vm && vm.a.val !== "restart", row: 1 }); x += span; } });
    cells.forEach((r, j) => r.forEach((c) => { if (c.cont) return; for (let y = j + 1; y < cells.length; y++) { const d = cells[y].find((k) => k.x === c.x); if (d?.cont && d.span === c.span) c.row++; else break; } }));
    const nc = Math.max(1, ...cells.map((r) => (r.length ? r.at(-1).x + r.at(-1).span : 0))); while (grid.length < nc) grid.push(0);
    // Grille absente ou nulle : largeurs lues dans les cellules.
    for (const r of cells) for (const c of r) if (c.span === 1 && !grid[c.x] && c.q?.get("tcW")?.a.type !== "pct") grid[c.x] = tw(c.q?.get("tcW")?.a.w);
    const sum = grid.reduce((a, b) => a + b, 0), tW = pr?.get("tblW")?.a, avail = cx.width, W = tW?.type === "pct" ? avail * Math.min(1, num(tW.w) / (String(tW.w).includes("%") ? 100 : 5000)) : tW?.type === "dxa" && num(tW.w) ? tw(tW.w) : sum || avail, k = sum ? W / sum : 0, jc = pr?.val("jc"), ind = tw(pr?.get("tblInd")?.a.w) - (modern || cx.tbl ? 0 : mar.left);
    const NR = rows.length; let head = "", bodyRows = "", inHead = true;
    rows.forEach((r, j) => {
      const tp = r.get("trPr"), h = tp?.get("trHeight"), isHead = inHead && on(tp?.get("tblHeader")); if (!isHead) inHead = false; let tr = "";
      for (const c of cells[j]) {
        if (c.cont) continue;
        const names = ["wholeTable"], f1 = L("firstRow", 0x20), fc = L("firstColumn", 0x80); if (!["1", "true"].includes(look.noHBand) && !(look.noHBand === undefined && parseInt(look.val || "0", 16) & 0x200)) names.push((j - (f1 ? 1 : 0)) % 2 ? "band2Horz" : "band1Horz"); if (!["1", "true"].includes(look.noVBand) && !(look.noVBand === undefined && parseInt(look.val || "0600", 16) & 0x400)) names.push((c.x - (fc ? 1 : 0)) % 2 ? "band2Vert" : "band1Vert"); if (fc && c.x === 0) names.push("firstCol"); if (L("lastColumn", 0x100) && c.x + c.span === nc) names.push("lastCol"); if (f1 && j === 0) names.push("firstRow"); if (L("lastRow", 0x40) && j === NR - 1) names.push("lastRow");
        const edge = { top: j === 0 ? bd.top : bd.insideH, bottom: j + c.row === NR ? bd.bottom : bd.insideH, left: c.x === 0 ? bd.left : bd.insideV, right: c.x + c.span === nc ? bd.right : bd.insideV }; let shd = base.shd, va, tb = { p: null, pp: [...base.pp], r: { ...base.r } };
        for (const n of names) for (const s of cond[n] || []) { const b = borders(s.get("tcPr/tcBorders")); for (const e of ["top", "bottom", "left", "right"]) if (b[e]) edge[e] = b[e]; if (j > 0 && b.insideH) edge.top = b.insideH; if (c.x > 0 && b.insideV) edge.left = b.insideV; if (s.get("tcPr/shd")) shd = themed(s.get("tcPr/shd"), "fill", "themeFill") || shd; va = s.val("tcPr/vAlign") || va; if (s.get("pPr")) tb.pp.push(s.get("pPr")); tb.r = rp(s.get("rPr"), tb.r); }
        const ob = borders(c.q?.get("tcBorders")); for (const e of ["top", "bottom", "left", "right"]) if (ob[e]) edge[e] = ob[e]; if (c.q?.get("shd")) shd = c.q.get("shd").a.fill === "auto" ? null : themed(c.q.get("shd"), "fill", "themeFill"); va = c.q?.val("vAlign") || va; const m = { ...mar }; for (const e of c.q?.get("tcMar")?.c || []) m[{ start: "left", end: "right" }[e.n] || e.n] = tw(e.a.w);
        const cw = grid.slice(c.x, c.x + c.span).reduce((a, b) => a + b, 0) * k, dir = c.q?.val("textDirection"), turn = dir && /btLr|tbRl/.test(dir) ? `writing-mode:vertical-rl;${dir === "btLr" ? "transform:rotate(180deg);" : ""}` : "";
        tr += `<td${c.span > 1 ? ` colspan="${c.span}"` : ""}${c.row > 1 ? ` rowspan="${c.row}"` : ""} style="padding:${r1(m.top)}pt ${r1(m.right)}pt ${r1(m.bottom)}pt ${r1(m.left)}pt;vertical-align:${{ center: "middle", bottom: "bottom" }[va] || "top"}${shd ? ";background:" + shd : ""}${["top", "right", "bottom", "left"].map((e) => (edge[e] ? `;border-${e}:${css(edge[e])}` : "")).join("")}">${turn ? `<div style="${turn}">` : ""}${blocks(c.c.c, { ...cx, tbl: tb, width: Math.max(10, cw - m.left - m.right) })}${turn ? "</div>" : ""}</td>`;
      }
      const row = `<tr style="${h ? `height:${tw(h.a.val)}pt;` : ""}${on(tp?.get("cantSplit")) ? "break-inside:avoid" : ""}">${tr}</tr>`; if (isHead && j < NR - 1) head += row; else bodyRows += row;
    });
    return `<table style="width:${r1(W)}pt;margin-left:${jc === "center" || jc === "right" || jc === "end" ? "auto" : r1(ind) + "pt"};margin-right:${jc === "center" ? "auto" : 0}"><colgroup>${grid.slice(0, nc).map((g) => `<col style="width:${g ? r1(g * k) + "pt" : "auto"}">`).join("")}</colgroup>${head ? `<thead>${head}</thead>` : ""}<tbody>${bodyRows}</tbody></table>`;
  }
  function blocks(list, cx, onSect) {
    const flat = []; const lay = (ns) => { for (const n of ns) if (n.n === "sdt") lay(n.get("sdtContent")?.c || []); else if (["ins", "customXml", "moveTo"].includes(n.n)) lay(n.c); else if (n.n === "p" || n.n === "tbl") flat.push(n); }; lay(list);
    let out = ""; flat.forEach((n, i) => { if (n.n === "tbl") { out += table(n, cx); return; } if (cx.tbl && i === flat.length - 1 && i && flat[i - 1].n === "tbl" && !n.get("r")) return; const r = para(n, cx, flat[i - 1], flat[i + 1]); out += r.html; if (r.sect && onSect) out = onSect(r.sect, out); }); return out;
  }

  // ---- sections
  const parts = [], sects = [...body.walk("sectPr")].filter((s) => !s.get("x")), geo = (s) => { const z = s?.get("pgSz")?.a || {}, g = s?.get("pgMar")?.a || {}; return { w: tw(z.w, 595.3), h: tw(z.h, 841.9), m: [Math.abs(tw(g.top, 70.9)), tw(g.right, 70.9), Math.abs(tw(g.bottom, 70.9)), tw(g.left, 70.9) + tw(g.gutter)], hd: tw(g.header, 35.4), fd: tw(g.footer, 35.4) }; };
  const cxOf = (g) => ({ rel: R, page: g, width: g.w - g.m[1] - g.m[3] }); let refs = {};
  const hfOf = (s, g) => {
    for (const r of [...(s?.all("headerReference") || []), ...(s?.all("footerReference") || [])]) refs[r.n[0] + r.a.type] = r.a["r:id"];
    const title = on(s?.get("titlePg")), one = (k) => { const t = R[refs[k]]?.target; if (!t) return ""; const x = xml(zip.text(t)), root = x.c.find((q) => /^(hdr|ftr)$/.test(q.n)); return root ? blocks(root.c, { ...cxOf(g), rel: rels(zip, t), hf: 1, fld: [] }) : ""; };
    const o = { header: { default: one("hdefault") }, footer: { default: one("fdefault") } }; if (title) { o.header.first = one("hfirst"); o.footer.first = one("ffirst"); } if (evenOdd) { o.header.even = one("heven"); o.footer.even = one("feven"); } return o;
  };
  let si = 0, bodyHtml = "", cur = geo(sects[0]), live = cxOf(cur); Object.assign(live, { live: 1 });
  const flush = (s, html) => {
    const g = geo(s), cols = s?.get("cols"), n = Math.min(12, num(cols?.a.num, 1)), wrap = `<div class="s"${n > 1 ? ` style="columns:${n};column-gap:${tw(cols.a.space, 36)}pt;column-fill:balance${on(cols.get("sep")) || cols.a.sep === "1" ? ";column-rule:.5pt solid #000" : ""}"` : ""}>${html}</div>`, type = s?.val("type") || "nextPage", last = parts.at(-1), hf = hfOf(s, g);
    if (last && type === "continuous" && Math.abs(last.w - g.w) < 1 && Math.abs(last.h - g.h) < 1) { last.body += wrap; } else parts.push({ ...g, body: wrap, ...hf, start: s?.get("pgNumType")?.a.start != null ? num(s.get("pgNumType").a.start) : null });
    si++; const nx2 = geo(sects[si]); Object.assign(live, cxOf(nx2)); return "";
  };
  bodyHtml = blocks(body.c, live, flush); flush(body.get("sectPr"), bodyHtml);
  if (notes.length) { const src = {}, z = notes.map(([k, id], i) => { const f = `word/${k}.xml`; src[k] ??= [xml(zip.text(f)), rels(zip, f)]; const n = [...src[k][0].walk(k.slice(0, -1))].find((q) => q.a.id === id); return n ? blocks(n.c, { ...cxOf(parts.at(-1)), rel: src[k][1], note: i + 1, fld: [] }) : ""; }).join(""); parts.at(-1).body += `<div style="border-top:.5pt solid #000;width:144pt;margin:18pt 0 4pt"></div>${z}`; }
  const lang = st.find("rPrDefault")?.find("lang")?.a.val || "fr-FR", core = xml(zip.text("docProps/core.xml"));
  return { parts, warn, evenOdd, tab: dfTab, lang: /^[\w-]+$/.test(lang) ? lang : "fr", title: core.find("title")?.t || "", author: core.find("creator")?.t || "", css: FACES };
}
