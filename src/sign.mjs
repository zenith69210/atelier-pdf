// Cryptographie des signatures : lecture de certificats .p12/.pfx, création du
// bloc CMS (PAdES B-B) et vérification. Aucun accès réseau, rien n'est mémorisé.
import crypto from "node:crypto";
import forge from "node-forge";
const { asn1, pki, pkcs12 } = forge;
const T = asn1.Type, U = asn1.Class.UNIVERSAL, C = asn1.Class.CONTEXT_SPECIFIC;

const bin = (b) => Buffer.from(b).toString("latin1");
const der = (o) => Buffer.from(asn1.toDer(o).getBytes(), "latin1");
const parse = (b) => asn1.fromDer(forge.util.createBuffer(bin(b)), { strict: false, parseAllBytes: false });
const seq = (...v) => asn1.create(U, T.SEQUENCE, true, v);
const set = (...v) => asn1.create(U, T.SET, true, v);
const oid = (s) => asn1.create(U, T.OID, false, asn1.oidToDer(s).getBytes());
const oct = (b) => asn1.create(U, T.OCTETSTRING, false, bin(b));
const int = (n) => asn1.create(U, T.INTEGER, false, asn1.integerToDer(n).getBytes());
const nul = () => asn1.create(U, T.NULL, false, "");
const ctx = (n, ...v) => asn1.create(C, n, true, v);

const OID = { data: "1.2.840.113549.1.7.1", signed: "1.2.840.113549.1.7.2", type: "1.2.840.113549.1.9.3", digest: "1.2.840.113549.1.9.4", time: "1.2.840.113549.1.9.5", certV2: "1.2.840.113549.1.9.16.2.47", sha256: "2.16.840.1.101.3.4.2.1", rsa: "1.2.840.113549.1.1.1", ecSha256: "1.2.840.10045.4.3.2", pss: "1.2.840.113549.1.1.10" };
const HASH = { "1.3.14.3.2.26": "sha1", [OID.sha256]: "sha256", "2.16.840.1.101.3.4.2.2": "sha384", "2.16.840.1.101.3.4.2.3": "sha512" };
const sha256 = (b) => crypto.createHash("sha256").update(b).digest();

/** Émetteur et numéro de série, repris tels quels du certificat. */
function issuerSerial(certDer) {
  const tbs = parse(certDer).value[0].value, o = tbs[0].tagClass === C ? 1 : 0;
  return { serial: tbs[o], issuer: tbs[o + 2] };
}

export function describeCert(x) {
  const get = (dn, k) => dn?.split("\n").find((l) => l.startsWith(k + "="))?.slice(k.length + 1).replace(/\\([,+"\\<>;=])/g, "$1") || "";
  const name = get(x.subject, "CN") || get(x.subject, "O") || "(sans nom)";
  return { name, org: get(x.subject, "O"), issuer: get(x.issuer, "CN") || get(x.issuer, "O") || "(inconnu)", from: +new Date(x.validFrom), to: +new Date(x.validTo), selfSigned: x.subject === x.issuer };
}

/** Ouvre un fichier .p12/.pfx. Lève { code: "PASSWORD" | "FORMAT" }. */
export function openP12(bytes, password) {
  const err = (code) => Object.assign(new Error(code), { code });
  let tree, p12;
  try { tree = asn1.fromDer(forge.util.createBuffer(bin(bytes)), false); } catch { throw err("FORMAT"); }
  for (const pw of password ? [password] : ["", null]) try { p12 = pkcs12.pkcs12FromAsn1(tree, false, pw); break; } catch (e) { if (!/password|MAC|decrypt/i.test(e.message)) throw err("FORMAT"); }
  if (!p12) throw err("PASSWORD");
  const certs = [], keys = [];
  for (const sc of p12.safeContents) for (const b of sc.safeBags) {
    if (b.type === pki.oids.certBag) { const a = b.cert ? pki.certificateToAsn1(b.cert) : b.asn1; if (a) certs.push(new crypto.X509Certificate(der(a))); }
    if (b.type === pki.oids.keyBag || b.type === pki.oids.pkcs8ShroudedKeyBag) keys.push(b.key ? crypto.createPrivateKey(pki.privateKeyToPem(b.key)) : crypto.createPrivateKey({ key: der(b.asn1), format: "der", type: "pkcs8" }));
  }
  for (const key of keys) { const cert = certs.find((c) => c.checkPrivateKey(key)); if (cert) return { key, cert, chain: buildChain(cert, certs), usage: keyUsage(cert.raw) }; }
  throw err("FORMAT");
}

function buildChain(cert, all) {
  const out = [cert];
  for (let c = cert; out.length < 10; ) { const up = all.find((x) => !out.includes(x) && c.checkIssued(x)); if (!up) break; out.push((c = up)); }
  return out;
}

/** true si le certificat autorise la signature (ou ne précise rien). */
function keyUsage(raw) {
  const ext = parse(raw).value[0].value.find((v) => v.tagClass === C && v.type === 3);
  for (const e of ext?.value[0].value || []) if (asn1.derToOid(e.value[0].value) === "2.5.29.15") return !!(asn1.fromDer(e.value.at(-1).value).value.charCodeAt(1) & 0xc0);
  return true;
}

/** Bloc CMS détaché avec attribut signing-certificate-v2 (PAdES B-B). */
export function signCms(data, { key, cert, chain }) {
  const { issuer, serial } = issuerSerial(cert.raw), ec = key.asymmetricKeyType === "ec";
  if (!ec && key.asymmetricKeyType !== "rsa") throw new Error("Type de clé non pris en charge");
  const attr = (o, v) => seq(oid(o), set(v));
  const certId = seq(oct(sha256(cert.raw)), seq(seq(ctx(4, issuer)), serial));
  // Un SET OF en DER doit être trié.
  const attrs = [attr(OID.type, oid(OID.data)), attr(OID.digest, oct(sha256(data))), attr(OID.certV2, seq(seq(certId)))].sort((a, b) => Buffer.compare(der(a), der(b)));
  const sig = crypto.sign("sha256", der(set(...attrs)), key);
  const signer = seq(int(1), seq(issuer, serial), seq(oid(OID.sha256), nul()), ctx(0, ...attrs), ec ? seq(oid(OID.ecSha256)) : seq(oid(OID.rsa), nul()), oct(sig));
  const signed = seq(int(1), set(seq(oid(OID.sha256), nul())), seq(oid(OID.data)), ctx(0, ...chain.map((c) => parse(c.raw))), set(signer));
  return der(seq(oid(OID.signed), ctx(0, signed)));
}

/** Vérifie un bloc CMS sur `data`. state : ok | bad | unknown. */
export function verifyCms(cms, data) {
  try {
    const sd = parse(cms).value[1].value[0].value;
    const certs = (sd.find((v) => v.tagClass === C && v.type === 0)?.value || []).map((c) => new crypto.X509Certificate(der(c)));
    const si = sd.at(-1).value[0].value;
    const serial = der(si[1].value[1]), issuer = der(si[1].value[0]);
    const cert = certs.find((c) => { const i = issuerSerial(c.raw); return der(i.serial).equals(serial) && der(i.issuer).equals(issuer); });
    if (!cert) return { state: "unknown" };
    const info = describeCert(cert);
    const hash = HASH[asn1.derToOid(si[2].value[0].value)], attrs = si[3].tagClass === C ? si[3] : null, k = attrs ? 4 : 3;
    const alg = asn1.derToOid(si[k].value[0].value), sig = Buffer.from(si[k + 1].value, "latin1");
    if (!hash || alg === OID.pss) return { state: "unknown", ...info };
    let signedBytes = data;
    if (attrs) {
      const find = (o) => attrs.value.find((a) => asn1.derToOid(a.value[0].value) === o)?.value[1].value[0];
      const d = find(OID.digest);
      if (!d || !crypto.createHash(hash).update(data).digest().equals(Buffer.from(d.value, "latin1"))) return { state: "bad", ...info };
      signedBytes = der(set(...attrs.value));
      const t = find(OID.time);
      if (t) info.time = +(t.type === T.UTCTIME ? asn1.utcTimeToDate(t.value) : asn1.generalizedTimeToDate(t.value));
    }
    return { state: crypto.verify(hash, signedBytes, cert.publicKey, sig) ? "ok" : "bad", ...info };
  } catch { return { state: "unknown" }; }
}

/** Certificat personnel auto-signé, protégé par mot de passe (.p12). */
export function createP12({ name, org, email, password, years = 3 }) {
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 3072 });
  const key = pki.privateKeyFromPem(privateKey.export({ type: "pkcs1", format: "pem" })), cert = pki.createCertificate();
  cert.publicKey = pki.setRsaPublicKey(key.n, key.e);
  cert.serialNumber = "01" + crypto.randomBytes(15).toString("hex");
  cert.validity.notBefore = new Date(Date.now() - 60000);
  cert.validity.notAfter = new Date(); cert.validity.notAfter.setFullYear(cert.validity.notAfter.getFullYear() + years);
  const a = (n, v) => ({ name: n, value: v, valueTagClass: T.UTF8 });
  const dn = [a("commonName", name), ...(org ? [a("organizationName", org)] : [])];
  cert.setSubject(dn); cert.setIssuer(dn);
  cert.setExtensions([{ name: "basicConstraints", cA: false, critical: true }, { name: "keyUsage", digitalSignature: true, nonRepudiation: true, critical: true }, { name: "subjectKeyIdentifier" }, ...(email ? [{ name: "subjectAltName", altNames: [{ type: 1, value: email }] }] : [])]);
  cert.sign(key, forge.md.sha256.create());
  return der(pkcs12.toPkcs12Asn1(key, [cert], password, { algorithm: "aes256", count: 100000, friendlyName: "Atelier PDF" }));
}
