; The updater and this installer use the same per-user setting. Never reset it
; during an in-app update. Silent deployments can explicitly opt out as well.
!include "nsDialogs.nsh"
!include "FileFunc.nsh"

!macro customPageAfterChangeDir
  Var tabulaAutoCheck
  Var tabulaCheckBox
  Page custom TabulaPrivacy TabulaPrivacyLeave

  Function TabulaReadPolicy
    Pop $0
    ExecShell "open" "$PLUGINSDIR\Tabula-privacy.txt"
  FunctionEnd

  Function TabulaPrivacy
    ${If} ${isUpdated}
      Abort
    ${EndIf}
    InitPluginsDir
    File "/oname=$PLUGINSDIR\Tabula-privacy.txt" "${PROJECT_DIR}\docs\PRIVACY.md"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}

    ${If} $LANGUAGE == 2052
    ${OrIf} $LANGUAGE == 1028
    ${OrIf} $LANGUAGE == 3076
      !insertmacro MUI_HEADER_TEXT "隐私与更新" "选择 Tabula 何时连接 GitHub。"
      ${NSD_CreateLabel} 0 0 100% 78u "文件浏览、搜索和解压在本机完成。设置、历史和日志保存在本机，日志可能包含路径。$\r$\n$\r$\n开启自动检查后，Tabula 会在启动后及每 6 小时向 GitHub 查询版本。GitHub 会收到 IP 地址等连接信息。Tabula 不会在更新请求中发送文件、密码或本机的更新标识。$\r$\n$\r$\n下载与安装更新需你确认。可在「设置 → 关于」更改此选项或手动检查。"
      Pop $0
      ${NSD_CreateLink} 0 82u 100% 14u "阅读完整隐私政策（本地文件）"
      Pop $0
      ${NSD_OnClick} $0 TabulaReadPolicy
      ${NSD_CreateCheckbox} 0 108u 100% 18u "自动检查更新"
    ${Else}
      !insertmacro MUI_HEADER_TEXT "Privacy and updates" "Choose when Tabula contacts GitHub."
      ${NSD_CreateLabel} 0 0 100% 84u "Files are processed locally. Settings, history and logs stay on this computer. Logs can include file paths.$\r$\n$\r$\nAutomatic checks contact GitHub after startup and every six hours. GitHub receives connection details including your IP address. Update requests exclude your files, passwords and local updater ID.$\r$\n$\r$\nYou choose when to download and install. Change this option or check manually in Settings > About."
      Pop $0
      ${NSD_CreateLink} 0 88u 100% 14u "Read the full privacy policy (local file)"
      Pop $0
      ${NSD_OnClick} $0 TabulaReadPolicy
      ${NSD_CreateCheckbox} 0 108u 100% 18u "Check for updates automatically"
    ${EndIf}
    Pop $tabulaCheckBox
    SetShellVarContext current
    ${GetParameters} $0
    ClearErrors
    ${GetOptions} $0 "/NoAutoUpdates" $1
    ${If} ${Errors}
    ${AndIfNot} ${FileExists} "$APPDATA\Tabula\updates-disabled"
      ${NSD_Check} $tabulaCheckBox
    ${EndIf}
    ClearErrors
    ${If} $installMode == all
      SetShellVarContext all
    ${EndIf}
    nsDialogs::Show
  FunctionEnd

  Function TabulaPrivacyLeave
    ${NSD_GetState} $tabulaCheckBox $tabulaAutoCheck
  FunctionEnd
!macroend

!macro customInstall
  ${If} $tabulaAutoCheck == ""
    ${GetParameters} $0
    ClearErrors
    ${GetOptions} $0 "/NoAutoUpdates" $1
    ${IfNot} ${Errors}
      StrCpy $tabulaAutoCheck ${BST_UNCHECKED}
    ${EndIf}
  ${EndIf}
  ClearErrors
  SetShellVarContext current
  ${If} $tabulaAutoCheck == ""
    ; A silent install or upgrade without an explicit preference preserves the marker.
  ${ElseIf} $tabulaAutoCheck == "${BST_UNCHECKED}"
    CreateDirectory "$APPDATA\Tabula"
    FileOpen $0 "$APPDATA\Tabula\updates-disabled" a
    ${If} ${Errors}
      MessageBox MB_ICONSTOP "Unable to save update preferences. / 无法保存自动更新设置。" /SD IDOK
      Abort
    ${EndIf}
    FileClose $0
  ${ElseIf} $tabulaAutoCheck == "${BST_CHECKED}"
    Delete "$APPDATA\Tabula\updates-disabled"
  ${EndIf}
  ${If} $installMode == all
    SetShellVarContext all
  ${EndIf}
!macroend
