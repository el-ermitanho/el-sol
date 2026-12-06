# Quita la extensión XIX · El Sol de VS Code y Kiro.
# Tus planes de prueba (carpetas pruebas\ de cada proyecto) no se tocan.
# La clave de Gemini queda en el almacenamiento seguro del editor; si quedó una vieja en %APPDATA%\ElSol\config.json, bórrala a mano.
foreach ($editor in @("code", "kiro")) {
    if (Get-Command $editor -ErrorAction SilentlyContinue) {
        & $editor --uninstall-extension davidsant7e.el-sol | Out-Null
        Write-Host "Extensión quitada de $editor."
    }
}
Write-Host "Listo."
