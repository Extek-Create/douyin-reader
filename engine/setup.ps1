# 一键建引擎虚拟环境。在仓库根目录执行：powershell -ExecutionPolicy Bypass -File engine\setup.ps1
# 可选参数：-Python <路径> -Cuda -Dml
param(
  [string]$Python = "python",
  [switch]$Cuda,
  [switch]$Dml
)

$ErrorActionPreference = "Stop"
$engine = Split-Path -Parent $MyInvocation.MyCommand.Path
$venv = Join-Path $engine ".venv"
$py = Join-Path $venv "Scripts\python.exe"

if (-not (Test-Path $py)) {
  Write-Host "[1/3] 创建虚拟环境 $venv"
  & $Python -m venv $venv
} else {
  Write-Host "[1/3] 虚拟环境已存在，跳过"
}

Write-Host "[2/3] 安装基础依赖"
& $py -m pip install --upgrade pip
& $py -m pip install -r (Join-Path $engine "requirements.txt")

if ($Cuda) {
  Write-Host "[2b] 安装 CUDA 运行库"
  & $py -m pip install nvidia-cublas-cu12 nvidia-cudnn-cu12 nvidia-cuda-runtime-cu12 nvidia-cuda-nvrtc-cu12
}
if ($Dml) {
  Write-Host "[2c] 安装 DirectML"
  & $py -m pip install onnxruntime-directml
}

Write-Host "[3/3] 自检"
& $py -c "import rapidocr_onnxruntime, faster_whisper, numpy, yaml; print('engine ok')"
Write-Host "完成。模型缓存默认落在 engine\models，首次转写时自动下载。"
