# Vérifie des fiches Factur-X avec les schémas et règles officiels : python valide.py fichiers.xml|pdf… (demande factur-x et saxonche)
import sys, os, re, facturx
from lxml import etree
from saxonche import PySaxonProcessor
R = os.path.join(os.path.dirname(facturx.__file__), "xsd_and_schematron"); bad = 0
with PySaxonProcessor(license=False) as p:
    x = p.new_xslt30_processor(); S = {n: x.compile_stylesheet(stylesheet_file=os.path.join(R, f)) for n, f in (("EN16931", "facturx-en16931/FACTUR-X_EN16931.xslt"), ("France", "cii-schematron-fr-ctc/BR-FR-Flux2-Schematron-CII.xslt"))}
    for f in sys.argv[1:]:
        b = open(f, "rb").read(); errs = []
        if f.endswith(".pdf"):
            name, b = facturx.get_facturx_xml_from_pdf(b, check_xsd=True)
        try: facturx.xml_check_xsd(b, flavor="factur-x", level="en16931")
        except Exception as e: errs.append("XSD " + str(e)[:600])
        t = "/tmp/fiche-%d.xml" % os.getpid(); open(t, "wb").write(b); rules = 0
        for n, s in S.items():
            o = etree.fromstring(s.transform_to_string(source_file=t).encode()); ns = {"s": "http://purl.oclc.org/dsdl/svrl"}; rules += len(o.findall(".//s:fired-rule", ns))
            for a in o.findall(".//s:failed-assert", ns) + o.findall(".//s:successful-report", ns): errs.append("%s %s %s" % (n, a.get("flag") or "", re.sub(r"\s+", " ", "".join(a.itertext())).strip()[:330]))
        os.remove(t); fatal = [e for e in errs if " warning " not in e]; bad += bool(fatal); print("ECHEC" if fatal else "OK   ", os.path.basename(f), rules, "règles"); [print("   ", e) for e in errs]
sys.exit(1 if bad else 0)
