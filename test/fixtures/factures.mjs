// Cas de factures servant aux tests et à la validation par les règles officielles.
const seller = { name: "Atelier Durand & Fils", siret: "73282932000074", vat: "FR44732829320", street: "12 rue des Lilas", zip: "69003", city: "Lyon" }, fr = { kind: "fr", name: "Société Exemple", siret: "55208131766522", vat: "", street: "4 avenue Foch", zip: "75016", city: "Paris" }, be = { kind: "etranger", name: "Exemple SRL", vat: "BE0428759497", street: "Rue Neuve 1", zip: "1000", city: "Bruxelles", country: "BE", email: "compta@exemple.be" };
const base = { number: "F2026-041", type: "380", nature: "S", date: "2026-12-23", due: "2027-01-22", seller, buyer: fr, iban: "FR14 2004 1010 0505 0001 3M02 606", bic: "PSSTFRPPLYO", lines: [{ name: "Audit <complet>", qty: "3", unit: "DAY", price: "800", tax: "20" }] };
export const CASES = {
  simple: base,
  taux: { ...base, nature: "M", order: "BC-12", delivery: "2026-12-20", free: "Merci de votre confiance.", lines: [...base.lines, { name: "Livres", qty: "7", unit: "C62", price: "12,355", tax: "5.5" }, { name: "Repas", qty: "2", unit: "C62", price: "18.90", tax: "10" }, { name: "Remise", qty: "-1", unit: "C62", price: "50", tax: "20" }, { name: "Câble", qty: "12,75", unit: "MTR", price: "0,3333", tax: "20" }] },
  franchise: { ...base, seller: { ...seller, vat: "" }, lines: [{ name: "Cours", qty: "1", unit: "HUR", price: "45", tax: "franchise" }] },
  avoir: { ...base, number: "A2026-003", type: "381", due: "", previous: "F2026-040", previousDate: "2026-11-30" },
  payee: { ...base, nature: "B", paid: "2880" }, acompte: { ...base, paid: "500,50", due: "", terms: "À réception" },
  intracom: { ...base, nature: "B", buyer: be, delivery: "2026-12-21", lines: [{ name: "Machine", qty: "1", unit: "C62", price: "15000", tax: "intracom" }] },
  export: { ...base, nature: "B", buyer: { ...be, name: "Example Ltd", vat: "", country: "CH", city: "Genève", email: "a.b@example.ch" }, lines: [{ name: "Montre", qty: "1", unit: "C62", price: "999.99", tax: "export" }] },
  autoliquidation: { ...base, buyer: { ...fr, vat: "FR" + String((12 + 3 * (552081317 % 97)) % 97).padStart(2, "0") + "552081317" }, lines: [{ name: "Sous-traitance de travaux", qty: "1", unit: "LS", price: "4200", tax: "autoliquidation" }] },
  particulier: { ...base, buyer: { kind: "particulier", name: "Camille Martin", street: "8 place Bellecour", zip: "69002", city: "Lyon", country: "FR", email: "camille.martin@exemple.fr" } },
};
