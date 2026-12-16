Unicode True
!include "x64.nsh"
!include "LogicLib.nsh"
Name "DarkBurn"
OutFile "../artifacts/DarkBurn-Setup-x64.exe"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\DarkBurn"
Icon "../src-tauri/icons/icon.ico"
UninstallIcon "../src-tauri/icons/icon.ico"
ShowInstDetails show
SetCompressor lzma
Page directory
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
Section "DarkBurn"
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File "../src-tauri/target/x86_64-pc-windows-gnu/release/darkburn.exe"
  File "../src-tauri/target/x86_64-pc-windows-gnu/release/WebView2Loader.dll"
  File "../artifacts/ThirdParty.txt"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortCut "$SMPROGRAMS\DarkBurn.lnk" "$INSTDIR\darkburn.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\DarkBurn" "DisplayName" "DarkBurn"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\DarkBurn" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\DarkBurn" "DisplayIcon" "$INSTDIR\darkburn.exe"
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  DetailPrint "Checking Microsoft Edge WebView2 runtime"
  SetCompress off
  File "../artifacts/WebView2RuntimeInstallerX64.exe"
  ExecWait '"$PLUGINSDIR\WebView2RuntimeInstallerX64.exe" /silent /install' $0
  DetailPrint "WebView2 returned $0. Existing newer runtimes can also be used."
SectionEnd
Section "Uninstall"
  Delete "$SMPROGRAMS\DarkBurn.lnk"
  Delete "$INSTDIR\darkburn.exe"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\ThirdParty.txt"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\DarkBurn"
SectionEnd
