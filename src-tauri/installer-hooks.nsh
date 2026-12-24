!macro NSIS_HOOK_POSTUNINSTALL
  ; Do not prompt during silent uninstalls or automated app updates.
  IfSilent skip_texsmith_uninstall_hooks
  ${If} $UpdateMode == 1
    Goto skip_texsmith_uninstall_hooks
  ${EndIf}

  ; $DOCUMENTS automatically follows OneDrive Documents redirection on Windows.
  IfFileExists "$DOCUMENTS\TeXsmith\*.*" 0 skip_texsmith_projects_prompt
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 \
      "Also delete your saved TeXsmith projects in:$\n$\n$DOCUMENTS\TeXsmith$\n$\nThis cannot be undone." \
      IDNO skip_texsmith_projects_prompt
    RMDir /r "$DOCUMENTS\TeXsmith"
  skip_texsmith_projects_prompt:

  ; Optional clean uninstall of MiKTeX (and legacy Strawberry Perl, if present).
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 \
    "Clean uninstall: also uninstall MiKTeX (and legacy Strawberry Perl, if installed)?$\n$\nChoose No if you use MiKTeX for other apps." \
    IDNO skip_texsmith_deps_prompt
    nsExec::ExecToLog 'winget uninstall --id MiKTeX.MiKTeX -e --accept-source-agreements'
    nsExec::ExecToLog 'winget uninstall --id StrawberryPerl.StrawberryPerl -e --accept-source-agreements'
  skip_texsmith_deps_prompt:

  skip_texsmith_uninstall_hooks:
!macroend
