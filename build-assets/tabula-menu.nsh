!macro customUnInstall
  ${IfNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Classes\Directory\shell\Tabula"
    DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\Tabula"
  ${EndIf}
!macroend
