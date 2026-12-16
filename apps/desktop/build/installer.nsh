; Tareas "Karbon POS vigilante - <usuario>" que reabren la app si se cierra (KRB-13, ADR 0018).
; Se borran al instalar (para que no reabran la versión anterior a mitad de la actualización; la
; app las vuelve a crear al abrir) y al desinstalar, para todos los usuarios del equipo.
!macro removeKarbonWatchdog
  nsExec::Exec `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Get-ScheduledTask -TaskName 'Karbon POS vigilante*' -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$$false"`
!macroend

!macro customInit
  !insertmacro removeKarbonWatchdog
!macroend

; El backend corre con el mismo ejecutable (ELECTRON_RUN_AS_NODE), así que basta una regla
; por programa. Solo redes privadas y de dominio: en una red pública (Wi-Fi de un centro
; comercial, por ejemplo) el servidor no queda expuesto.
!macro customInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Karbon POS"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Karbon POS" dir=in action=allow program="$INSTDIR\${APP_EXECUTABLE_FILENAME}" enable=yes profile=private,domain'
!macroend

!macro customUnInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Karbon POS"'
  !insertmacro removeKarbonWatchdog
!macroend
