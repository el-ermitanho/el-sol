# XIX · El Sol — instalación en Windows.
#   1. Instala la extensión en VS Code y en Kiro (los que encuentre).
#   2. Indica cómo poner la clave de Gemini (se guarda en el almacenamiento seguro del editor, no en archivos).
# No necesita Node.js: la extensión corre con el motor del propio editor.
# Para quitarla: Desinstalar.bat.

$ErrorActionPreference = "Stop"
$vsix = Get-ChildItem (Join-Path $PSScriptRoot "dist") -Filter "el-sol-*.vsix" | Sort-Object Name | Select-Object -Last 1
Write-Host "XIX · El Sol" -ForegroundColor Yellow
if (-not $vsix) { Write-Host "No encontré dist\el-sol-*.vsix." -ForegroundColor Red; exit 1 }

# 1) extensión
$instalada = $false
foreach ($editor in @("code", "kiro")) {
    if (Get-Command $editor -ErrorAction SilentlyContinue) {
        & $editor --install-extension $vsix.FullName --force | Out-Null
        Write-Host "Extensión instalada en $editor."
        $instalada = $true
    } else {
        Write-Host "No encontré '$editor' en la terminal (si lo tienes: Extensiones → ··· → Instalar desde VSIX → $($vsix.FullName))."
    }
}

# 2) clave de Gemini: ya no se guarda en archivos de texto
$propia = Join-Path $env:APPDATA "ElSol\config.json"
Write-Host ""
if ($env:GEMINI_API_KEY) {
    Write-Host "Se usará la clave de la variable GEMINI_API_KEY."
} else {
    Write-Host "Clave de Gemini (opcional): abre el editor y usa «El Sol: Configurar clave de Gemini»."
    Write-Host "Se guarda en el almacenamiento seguro del editor, no en un archivo."
}
if (Test-Path $propia) {
    Write-Host "Si tenías una clave en $propia, la extensión la pasa sola al almacenamiento seguro la primera vez que se abra y la quita de ese archivo."
}
Write-Host "Sin clave puedes usar Ollama (local y gratis): instala Ollama, corre 'ollama pull qwen3.5:4b' y pon el ajuste elsol.proveedor en ollama."

Write-Host ""
if ($instalada) {
    Write-Host "Listo. Abre tu proyecto y usa Ctrl+Alt+Shift+T (o Ctrl+Shift+P → «El Sol: Nuevo plan de pruebas»)." -ForegroundColor Green
} else {
    Write-Host "No se instaló en ningún editor: hazlo a mano con «Instalar desde VSIX»." -ForegroundColor Yellow
}
