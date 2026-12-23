# Atelier PDF

Application de bureau Mac et Windows pour créer, convertir, modifier et assembler des PDF, sans envoi de document sur Internet.

## Accès à Internet

- Polices gratuites : quand vous en demandez une, seul son nom est transmis à Google Fonts.
- « Page web en PDF » : la page dont vous donnez l'adresse est chargée.
- Contrôle des failles : une fois par jour, les noms et versions des composants sont comparés aux failles publiées (api.osv.dev et registry.npmjs.org). Désactivable dans « Mises à jour et sécurité ».
- Mises à jour : la fiche signée et le nouvel installateur sont lus à l'adresse `feed` de `src/update.json`. Ce sont les versions publiées sur la page GitHub du projet.

## Publier une mise à jour

`npm run maj` met à jour les composants, contrôle les failles, lance les tests, fabrique les installateurs et signe `dist/maj.json`. Il s'arrête à la première anomalie. Publiez ensuite le contenu de `dist/` à l'adresse `feed`, en https.

`.github/workflows/maj.yml` fait la même chose chaque lundi sur GitHub, et publie si un composant a changé. La clé y est enregistrée dans le secret `CLE_MAJ`. `.github/workflows/relance.yml` relance les exécutions que GitHub abandonne faute de machine libre, jusqu'à 12 essais ; un vrai échec n'est pas relancé.

**`cles/maj-privee.pem` est la clé de vos mises à jour.** Gardez-en une copie en lieu sûr et ne la donnez à personne : qui la possède peut faire installer ce qu'il veut, et sans elle les applications déjà installées refuseront toute mise à jour.

## Commandes

    npm install
    npm start          # lancer sans installer
    npm test           # tests du moteur
    npm run build:mac  # installateurs Mac dans dist/
    npm run build:win  # installateur Windows dans dist/

- `src/engine.mjs` : toutes les opérations PDF
- `src/worker.mjs` : processus isolé qui exécute le moteur
- `src/sign.mjs` : certificats, signature PAdES B-B et vérification
- `src/fonts.mjs`, `src/fonts-catalog.json` : polices installées et catalogue des polices libres
- `src/compare.mjs` : comparaison de deux documents (texte, mise en forme, images)
- `src/word.mjs` : conversion en Word (paragraphes, listes, tableaux, colonnes, images)
- `src/excel.mjs`, `src/slides.mjs` : conversion en Excel et en PowerPoint
- `src/office.mjs`, `src/docx-html.mjs`, `src/xlsx-html.mjs`, `src/pptx-html.mjs`, `src/ooxml.mjs` : lecture de Word, Excel, CSV et PowerPoint
- `src/print.js` : mise en page de ces documents et des pages web en PDF, fenêtre isolée
- `src/update.js`, `src/update.json` : mises à jour signées et contrôle des failles
- `outils/maj.mjs` : fabrication et signature d'une version
- `src/pdfa.mjs`, `src/type1.mjs` : copies PDF/A-2b et 3b, conversion des anciennes polices
- `src/facture.mjs` : factures Factur-X (calculs, règles françaises, XML, lecture)
- `outils/conformite.mjs`, `test/fixtures/valide.py` : fichiers soumis à veraPDF et aux règles officielles Factur-X
- `src/sheets.mjs` : mise en page d'impression (plusieurs pages, livret, affiche, recto verso)
- `src/ocr.mjs` : reconnaissance de texte hors ligne (Tesseract, français et anglais)
- `src/main.js`, `src/preload.js` : fenêtre, menus, fichiers, impression
- `src/ui/` : interface

## Limites connues

- Anciens formats .doc et .rtf : convertis sur Mac seulement, avec une mise en page simplifiée. Les anciens .xls et .ppt doivent d'abord être enregistrés en .xlsx ou .pptx.
- Word vers PDF : les notes de bas de page sont placées en fin de document. Les images EMF, WMF et TIFF ne sont pas reprises.
- PDF/A : niveaux 2b et 3b, contrôlés avec veraPDF. Les niveaux a et u, qui demandent un balisage ou un codage complets, ne sont pas proposés. Les signatures électroniques ne passent pas dans la copie.
- Factur-X : factures et avoirs en euros, profil EN 16931. Les remises se saisissent en lignes de quantité négative. L'application crée et lit les factures mais ne les transmet pas : il faut une plateforme agréée.
- Impression : sur Mac, envoi direct à l'imprimante ; sous Windows, pages envoyées en image à 300 ou 600 ppp.
- Pas de contrôle avant impression professionnelle ni d'envoi de demandes de signature en ligne.
- L'application n'est pas signée auprès d'Apple ni de Microsoft : un avertissement s'affiche à la première ouverture.

## Licence

Le moteur MuPDF est sous licence AGPL 3.0 : distribuer l'application à des tiers impose de leur fournir ce code source sous la même licence, ou d'acheter une licence commerciale à Artifex.

## Clic droit

- **Mac** : clic droit sur un document ou une photo > « Convertir en PDF avec Atelier PDF » (parfois dans « Actions rapides » ou « Services »). Le PDF est créé à côté du fichier, sans jamais remplacer un PDF existant. L'application doit être dans le dossier Applications et avoir été ouverte une fois. Pour retirer cette ligne : menu Atelier PDF > « Convertir en PDF » au clic droit dans le Finder ; faites-le avant de désinstaller l'application.
- **Windows** : clic droit > « Convertir en PDF avec Atelier PDF » ouvre le fichier converti, à enregistrer ensuite.
- **Photos d'iPhone (.heic)** : lues directement sur Mac. Sous Windows, il faut les extensions HEIF et HEVC du Microsoft Store.
