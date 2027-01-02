Unicode true
RequestExecutionLevel user
SetCompressor /SOLID /FINAL lzma
; FFmpeg 和 FFprobe 相邻存放，覆盖两个程序间约 99 MiB 的重复代码。
SetCompressorDictSize 112
Name "创作者工作台"
OutFile "${OUTPUT}"
Icon "${ICON}"
InstallDir "$EXEDIR\CreatorWorkbench"
ShowInstDetails nevershow
Page directory
Page instfiles
LoadLanguageFile "${NSISDIR}\Contrib\Language files\SimpChinese.nlf"
DirText "选择新的可写目录，建议使用默认路径。需要系统已有 WebView2。不会写入注册表、创建快捷方式或覆盖旧工作台。解包后请运行目录里的「创作者工作台.exe」。"

Section
  IfFileExists "$INSTDIR\*.*" occupied
  IfFileExists "$INSTDIR" occupied
  SetOutPath "$INSTDIR"
  SetOverwrite off
  ClearErrors
  File /r "${PAYLOAD}\*.*"
  IfErrors incomplete
  SetErrorLevel 0
  Goto done
occupied:
  MessageBox MB_ICONSTOP|MB_OK "目录已经存在。为保护本地数据，请选择一个全新的目录。" /SD IDOK
  SetErrorLevel 2
  Abort
incomplete:
  SetErrorLevel 1
  Abort "文件解包不完整。请检查剩余空间和目标路径长度。"
done:
SectionEnd
