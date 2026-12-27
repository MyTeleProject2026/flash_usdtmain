export function notFound(req,res){res.status(404).json({message:`Route not found: ${req.method} ${req.path}`});}

function safeErrorMessage(error) {
  return String(error?.message || "Request failed")
    .replace(/([?&](?:key|api[_-]?key|apikey|token|authorization)=)[^&\s]*/gi, "$1[REDACTED]")
    .replace(/(\b(?:x-api-key|tron-pro-api-key|authorization)\s*:\s*)[^\r\n]+/gi, "$1[REDACTED]");
}

function safeProviderDiagnostic(diagnostic) {
  if (!diagnostic || typeof diagnostic !== "object") return undefined;
  const safeToken = value => {
    const normalized = String(value ?? "").trim();
    return /^[A-Za-z0-9_.-]{1,80}$/.test(normalized) ? normalized : undefined;
  };
  const host = String(diagnostic.providerHost || "").trim().toLowerCase();
  const status = Number(diagnostic.upstreamStatus);
  return {
    operation: safeToken(diagnostic.operation),
    category: safeToken(diagnostic.category),
    providerHost: /^[a-z0-9.-]{1,253}$/.test(host) ? host : undefined,
    upstreamStatus: Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined,
    providerCode: safeToken(diagnostic.providerCode)
  };
}

export function errorHandler(error,_req,res,_next){
  const status=error.status||500;
  // Never log the raw Error object: Axios errors include request config, URLs,
  // and headers, which may contain provider credentials. Provider diagnostics
  // are logged only after reducing them to a strict, non-secret allowlist.
  const providerDiagnostic = safeProviderDiagnostic(error.providerDiagnostic);
  const rpcDiagnostic = safeProviderDiagnostic(error.rpcDiagnostic);
  console.error("Request failed",{
    name:String(error.name||"Error"),
    message:safeErrorMessage(error),
    code:error.code||undefined,
    status,
    ...(providerDiagnostic ? {providerDiagnostic} : {}),
    ...(rpcDiagnostic ? {rpcDiagnostic} : {})
  });
  if(status===429&&error.retryAfter)res.set("Retry-After",String(error.retryAfter));
  res.status(status).json({message:status<500||error.expose===true?error.message:"Internal server error",...(providerDiagnostic?{providerDiagnostic}:{}),...(rpcDiagnostic?{rpcDiagnostic}:{})});
}
