# PDF écrit avec de vraies polices Type 1, comme le fait LaTeX : python type1.py sortie.pdf (demande reportlab)
import glob, os, sys, reportlab
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics as P
R = os.path.join(os.path.dirname(reportlab.__file__), "fonts"); c = canvas.Canvas(sys.argv[1], pagesize=(595, 842)); y = 790
for a in sorted(glob.glob(R + "/*.afm")):
    b = a[:-4] + ".pfb"
    if os.path.exists(b):
        f = P.EmbeddedType1Face(a, b); P.registerTypeFace(f); P.registerFont(P.Font(f.name, f.name, "WinAnsiEncoding")); c.setFont(f.name, 18); c.drawString(40, y, "Été façade AVEC fin 123 " + f.name); y -= 38
c.save()
