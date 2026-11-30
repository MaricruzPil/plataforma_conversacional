[CmdletBinding()]
param(
  [string]$ApiBaseUrl = "https://ldkkwpyeui.execute-api.us-east-1.amazonaws.com",
  [string]$WebhookUrl = "https://maricruzproyectos.app.n8n.cloud/webhook/pc35-chat",
  [switch]$IncludeWebhookRead,
  [switch]$EnableWrites,
  [string]$ConversationId,
  [string]$RequestId,
  [string]$Question = "Prueba explícita de PC35"
)

$ErrorActionPreference = "Stop"

function Invoke-JsonGet {
  param([Parameter(Mandatory)][string]$Url)
  try {
    $response = Invoke-WebRequest -Uri $Url -Method Get -UseBasicParsing -TimeoutSec 20
    $data = $null
    try { $data = $response.Content | ConvertFrom-Json } catch { throw "Respuesta no JSON en $Url" }
    [pscustomobject]@{ Status = [int]$response.StatusCode; Data = $data }
  } catch {
    if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
      $status = [int]$_.Exception.Response.StatusCode
      throw "GET $Url respondió HTTP $status"
    }
    throw
  }
}

function Invoke-JsonPost {
  param([Parameter(Mandatory)][string]$Url, [Parameter(Mandatory)]$Body)
  $json = $Body | ConvertTo-Json -Depth 8
  try {
    $response = Invoke-WebRequest -Uri $Url -Method Post -ContentType "application/json" -Body $json -UseBasicParsing -TimeoutSec 25
    $data = $null
    try { $data = $response.Content | ConvertFrom-Json } catch { throw "Respuesta no JSON en $Url" }
    [pscustomobject]@{ Status = [int]$response.StatusCode; Data = $data }
  } catch {
    if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
      $status = [int]$_.Exception.Response.StatusCode
      throw "POST $Url respondió HTTP $status"
    }
    throw
  }
}

function Assert-Ok($Result, [string]$Label) {
  if ($Result.Status -lt 200 -or $Result.Status -ge 300) { throw "$Label falló con HTTP $($Result.Status)" }
  Write-Host "PASS $Label (HTTP $($Result.Status))" -ForegroundColor Green
}

Write-Host "PC35: pruebas públicas de solo lectura" -ForegroundColor Cyan
Assert-Ok (Invoke-JsonGet "$($ApiBaseUrl.TrimEnd('/'))/health") "GET /health"
$stats = Invoke-JsonGet "$($ApiBaseUrl.TrimEnd('/'))/monitor/stats"; Assert-Ok $stats "GET /monitor/stats"
$topics = Invoke-JsonGet "$($ApiBaseUrl.TrimEnd('/'))/monitor/topics"; Assert-Ok $topics "GET /monitor/topics"
$conversations = Invoke-JsonGet "$($ApiBaseUrl.TrimEnd('/'))/monitor/conversations?limit=20&offset=0"; Assert-Ok $conversations "GET /monitor/conversations"

if ($conversations.Data.conversaciones -and $conversations.Data.conversaciones.Count -gt 0) {
  $firstId = $conversations.Data.conversaciones[0].id
  $messages = Invoke-JsonGet "$($ApiBaseUrl.TrimEnd('/'))/monitor/conversations/$([uri]::EscapeDataString([string]$firstId))/messages?limit=100&offset=0"
  Assert-Ok $messages "GET /monitor/conversations/{id}/messages"
} else {
  Write-Host "INFO No hay conversaciones para probar la lectura de mensajes." -ForegroundColor Yellow
}

if ($IncludeWebhookRead) {
  $list = Invoke-JsonPost $WebhookUrl @{ action = "listar_conversaciones"; limit = 20; offset = 0 }
  Assert-Ok $list "POST listar_conversaciones"
  if ($list.Data.conversaciones -and $list.Data.conversaciones.Count -gt 0) {
    $webhookConversationId = $list.Data.conversaciones[0].id
    $webhookMessages = Invoke-JsonPost $WebhookUrl @{ action = "obtener_mensajes"; conversation_id = $webhookConversationId; limit = 100; offset = 0 }
    Assert-Ok $webhookMessages "POST obtener_mensajes"
  } else {
    Write-Host "INFO El webhook no devolvió conversaciones para probar mensajes." -ForegroundColor Yellow
  }
  Write-Host "PASS Webhook de lectura comprobado; no se generó contenido." -ForegroundColor Green
}

if ($EnableWrites) {
  if (-not $ConversationId -or -not $RequestId) { throw "-EnableWrites requiere -ConversationId y -RequestId explícitos." }
  $send = Invoke-JsonPost $WebhookUrl @{ action = "enviar_mensaje"; conversation_id = $ConversationId; request_id = $RequestId; pregunta = $Question; historial_limit = 20 }
  if ($send.Status -notin @(200, 202)) { throw "La prueba de escritura respondió HTTP $($send.Status)" }
  Write-Host "WRITE HTTP $($send.Status): solicitud enviada explícitamente; revisa consultar_estado con el mismo request_id." -ForegroundColor Yellow
}

Write-Host "Pruebas finalizadas." -ForegroundColor Cyan
