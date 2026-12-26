export function notFound(req,res){res.status(404).json({message:`Route not found: ${req.method} ${req.path}`});}

function safeErrorMessage(error) {
  return String(error?.message || "Request failed")
    .replace(/([?&](?:key|api[_-]?key|apikey|token|authorization)=)[^&\s]*/gi, "$1[REDACTED]")
    .replace(/(\b(?:x-api-key|tron-pro-api-key|authorization)\s*:\s*)[^\r\n]+/gi, "$1[REDACTED]");
}

function safeProviderDiagnostic(value) {
  if (!value || typeof value !== "object") return null;
  const allowed = ["operation", "category", "providerHost", "upstreamStatus", "providerCode", "retryAfter", "summary"];
  const result = {};
  for (const key of allowed) {
    const field = value[key];
    if (field == null || !["string", "number"].includes(typeof field)) continue;
    result[key] = typeof field === "string" ? field.slice(0, 160) : field;
  }
  return Object.keys(result).length ? result : null;
}

export function errorHandler(error,_req,res,_next){
  const status=error.status||500;
  // Never log the raw Error object: Axios errors include request config, URLs,
  // and headers, which may contain provider credentials.
  const providerDiagnostic = safeProviderDiagnostic(error.providerDiagnostic);\n  console.error("Request failed",{
    name:String(error.name||"Error"),
    message:safeErrorMessage(error),
    code:error.code||undefined,
    status
  });
  if(status===429&&error.retryAfter)res.set("Retry-After",String(error.retryAfter));
  res.status(status).json({message:status<500||error.expose===true?error.message:"Internal server error",...(providerDiagnostic?{providerDiagnostic}:{})});
}