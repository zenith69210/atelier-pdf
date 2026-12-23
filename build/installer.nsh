; Clic droit de Windows : « Ouvrir avec » et « Convertir en PDF ». Le programme par défaut de ces fichiers n'est jamais changé.
!macro clicDroit EXT
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".${EXT}" ""
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\.${EXT}\shell\AtelierPDF" "" "Convertir en PDF avec Atelier PDF"
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\.${EXT}\shell\AtelierPDF" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\.${EXT}\shell\AtelierPDF\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
!macroend
!macro sansClicDroit EXT
  DeleteRegKey SHCTX "Software\Classes\SystemFileAssociations\.${EXT}\shell\AtelierPDF"
!macroend
!macro customInstall
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".pdf" ""
  !insertmacro clicDroit "docx"
  !insertmacro clicDroit "docm"
  !insertmacro clicDroit "dotx"
  !insertmacro clicDroit "xlsx"
  !insertmacro clicDroit "xlsm"
  !insertmacro clicDroit "xltx"
  !insertmacro clicDroit "csv"
  !insertmacro clicDroit "pptx"
  !insertmacro clicDroit "pptm"
  !insertmacro clicDroit "ppsx"
  !insertmacro clicDroit "png"
  !insertmacro clicDroit "jpg"
  !insertmacro clicDroit "jpeg"
  !insertmacro clicDroit "gif"
  !insertmacro clicDroit "bmp"
  !insertmacro clicDroit "tif"
  !insertmacro clicDroit "tiff"
  !insertmacro clicDroit "webp"
  !insertmacro clicDroit "heic"
  !insertmacro clicDroit "heif"
  !insertmacro clicDroit "html"
  !insertmacro clicDroit "htm"
  !insertmacro clicDroit "txt"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
!macro customUnInstall
  DeleteRegKey SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}"
  !insertmacro sansClicDroit "docx"
  !insertmacro sansClicDroit "docm"
  !insertmacro sansClicDroit "dotx"
  !insertmacro sansClicDroit "xlsx"
  !insertmacro sansClicDroit "xlsm"
  !insertmacro sansClicDroit "xltx"
  !insertmacro sansClicDroit "csv"
  !insertmacro sansClicDroit "pptx"
  !insertmacro sansClicDroit "pptm"
  !insertmacro sansClicDroit "ppsx"
  !insertmacro sansClicDroit "png"
  !insertmacro sansClicDroit "jpg"
  !insertmacro sansClicDroit "jpeg"
  !insertmacro sansClicDroit "gif"
  !insertmacro sansClicDroit "bmp"
  !insertmacro sansClicDroit "tif"
  !insertmacro sansClicDroit "tiff"
  !insertmacro sansClicDroit "webp"
  !insertmacro sansClicDroit "heic"
  !insertmacro sansClicDroit "heif"
  !insertmacro sansClicDroit "html"
  !insertmacro sansClicDroit "htm"
  !insertmacro sansClicDroit "txt"
!macroend
