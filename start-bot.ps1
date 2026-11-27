$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

function Read-Secret([string]$prompt) {
    $secure = Read-Host $prompt -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
        return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }
}

if (-not $env:TELEGRAM_BOT_TOKEN) {
    $env:TELEGRAM_BOT_TOKEN = Read-Secret "Telegram bot token (required)"
}
if (-not $env:TELEGRAM_BOT_TOKEN) {
    throw "A Telegram bot token is required."
}

if (-not $env:GEMINI_API_KEY -and -not $env:OPENAI_API_KEY) {
    $googleKey = Read-Secret "Google AI Studio API key for voice features (optional, press Enter to skip)"
    if ($googleKey) {
        $env:GEMINI_API_KEY = $googleKey
    }
}
if (-not $env:GEMINI_API_KEY -and -not $env:OPENAI_API_KEY) {
    $openAiKey = Read-Secret "OpenAI API key for voice features (optional, press Enter to skip)"
    if ($openAiKey) {
        $env:OPENAI_API_KEY = $openAiKey
    }
}

Push-Location $root
try {
    & node "$root\bot\bot.js"
    if ($LASTEXITCODE -ne 0) {
        throw "The bot stopped with exit code $LASTEXITCODE."
    }
} finally {
    Pop-Location
    Remove-Item Env:TELEGRAM_BOT_TOKEN -ErrorAction SilentlyContinue
    Remove-Item Env:GEMINI_API_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:GOOGLE_API_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:OPENAI_API_KEY -ErrorAction SilentlyContinue
}
