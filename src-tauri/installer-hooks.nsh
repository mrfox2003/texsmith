!macro NSIS_HOOK_POSTUNINSTALL
  ; Do not prompt during silent uninstalls or automated app updates.
  IfSilent skip_texsmith_projects_prompt
  ${If} $UpdateMode == 1
    Goto skip_texsmith_projects_prompt
  ${EndIf}

  ; $DOCUMENTS automatically follows OneDrive Documents redirection on Windows.
  IfFileExists "$DOCUMENTS\TeXsmith\*.*" 0 skip_texsmith_projects_prompt
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 \
      "Also delete your saved TeXsmith projects in:$\n$\n$DOCUMENTS\TeXsmith$\n$\nThis cannot be undone." \
      IDNO skip_texsmith_projects_prompt
    RMDir /r "$DOCUMENTS\TeXsmith"

  skip_texsmith_projects_prompt:
!macroend
