# Installe l'application comme le ferait un utilisateur, puis essaie le clic droit « Convertir en PDF ».
$ErrorActionPreference = "Stop"; $C = "HKCU:\Software\Classes"
function Defaut($e) { (Get-ItemProperty -LiteralPath "$C\$e" -ErrorAction SilentlyContinue).'(default)' }
$types = ".docx", ".xlsx", ".pptx", ".png", ".jpg", ".txt", ".html"; $avant = $types | ForEach-Object { "$_=$(Defaut $_)" }
$exe = Get-ChildItem dist/Atelier-PDF-*-windows-x64.exe | Select-Object -First 1
$p = Start-Process $exe.FullName -ArgumentList "/S" -PassThru; if (-not $p.WaitForExit(120000)) { throw "installation trop longue" }; if ($p.ExitCode) { throw "installation : code $($p.ExitCode)" }
$apres = $types | ForEach-Object { "$_=$(Defaut $_)" }; if (Compare-Object $avant $apres) { throw "un programme par défaut a changé : $apres" }; "Programmes par défaut inchangés"
$cmd = $null; foreach ($i in 1..20) { $cmd = (Get-ItemProperty -LiteralPath "$C\SystemFileAssociations\.docx\shell\AtelierPDF\command" -ErrorAction SilentlyContinue).'(default)'; if ($cmd) { break }; Start-Sleep 1 }
if ($cmd -notmatch '^"(.+\.exe)" "%1"$') { throw "clic droit absent : $cmd" }; $app = $Matches[1]; if (-not (Test-Path -LiteralPath $app)) { throw "application absente : $app" }; "Clic droit : $cmd"
if ((Get-ItemProperty -LiteralPath "$C\SystemFileAssociations\.docx\shell\AtelierPDF").'(default)' -ne "Convertir en PDF avec Atelier PDF") { throw "libellé du clic droit incorrect" }
function Titre { Get-Process | Where-Object { $_.Path -eq $app -and $_.MainWindowTitle } | Select-Object -First 1 -ExpandProperty MainWindowTitle }
foreach ($f in "rapport.docx", "classeur.xlsx") {
  $src = (Resolve-Path "test/fixtures/office/$f").Path; Start-Process -FilePath $app -ArgumentList "`"$src`""
  $veut = [IO.Path]::ChangeExtension($f, ".pdf"); $t = ""; foreach ($i in 1..40) { $t = Titre; if ($t -like "$veut*") { break }; Start-Sleep 1 }; if ($t -notlike "$veut*") { throw "« $f » non converti, titre : $t" }; "$f ouvert et converti : $t"
}
Get-Process | Where-Object { $_.Path -eq $app } | Stop-Process -Force; Start-Sleep 2
$un = Get-ChildItem (Split-Path $app) -Filter "Uninstall*.exe" | Select-Object -First 1; Start-Process $un.FullName -ArgumentList "/S" -Wait; foreach ($i in 1..30) { if (-not (Test-Path -LiteralPath $app)) { break }; Start-Sleep 1 }
if (Test-Path -LiteralPath "$C\SystemFileAssociations\.docx\shell\AtelierPDF") { throw "clic droit encore présent après désinstallation" }; "Désinstallation propre"
