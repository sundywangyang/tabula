!include "${PROJECT_DIR}\build-assets\tabula-privacy.nsh"

; Keep in sync with DefaultFolder.cs. The backup lives in the private verb,
; independent of app preferences and the optional Explorer context menu.
!define TABULA_DIRECTORY "Software\Classes\Directory\shell"
!define TABULA_VERB "Tabula.OpenFolder"
!define TABULA_FOLDER_KEY "${TABULA_DIRECTORY}\${TABULA_VERB}"

!macro restoreFolderDefault
  Push $R0
  Push $R1
  ReadRegStr $R0 HKCU "${TABULA_FOLDER_KEY}\command" ""
  ${If} $R0 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --tabula-open "%1\."'
    ReadRegStr $R0 HKCU "${TABULA_DIRECTORY}" ""
    ${If} $R0 == "${TABULA_VERB}"
      ClearErrors
      ReadRegStr $R1 HKCU "${TABULA_FOLDER_KEY}" "PreviousVerb"
      ${If} ${Errors}
        DeleteRegValue HKCU "${TABULA_DIRECTORY}" ""
      ${Else}
        WriteRegStr HKCU "${TABULA_DIRECTORY}" "" "$R1"
      ${EndIf}
    ${EndIf}
    ReadRegStr $R0 HKCU "${TABULA_DIRECTORY}" ""
    ${If} $R0 != "${TABULA_VERB}"
      DeleteRegKey HKCU "${TABULA_FOLDER_KEY}"
    ${EndIf}
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${EndIf}
  Pop $R1
  Pop $R0
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    !insertmacro restoreFolderDefault
    DeleteRegKey HKCU "Software\Classes\Directory\shell\Tabula"
    DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\Tabula"
  ${EndIf}
!macroend
