// Cliente para cualquier servidor compatible con la API de OpenAI que sirva modelos abiertos:
// Ollama (http://localhost:11434/v1), vLLM, llama.cpp server, o proveedores como Groq, Together, DeepInfra u OpenRouter.
// Sin LLM_BASE_URL y LLM_MODEL, la app funciona igual con plantillas y expresiones regulares.

// Atajos: LLM_PROVIDER=deepseek (API de DeepSeek, muy barata) u ollama (local, gratis).
const PRESETS = {
  deepseek: { base: 'https://api.deepseek.com/v1', model: 'deepseek-chat', key: () => process.env.DEEPSEEK_API_KEY },
  ollama: { base: 'http://localhost:11434/v1', model: 'qwen2.5:7b', key: () => null },
};
export function llmConfig() {
  const pre = PRESETS[process.env.LLM_PROVIDER] || {};
  return {
    base: process.env.LLM_BASE_URL || pre.base,
    model: process.env.LLM_MODEL || pre.model,
    key: process.env.LLM_API_KEY || pre.key?.() || null,
  };
}
export const llmEnabled = () => { const c = llmConfig(); return !!(c.base && c.model); };

export async function chat(messages, { json = false, maxTokens = 400, timeoutMs = 25000 } = {}) {
  const cfg = llmConfig();
  const base = cfg.base.replace(/\/+$/, '');
  const r = await fetch(base + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cfg.key ? { Authorization: 'Bearer ' + cfg.key } : {}) },
    body: JSON.stringify({
      model: cfg.model, messages, temperature: 0.2, max_tokens: maxTokens,
      ...(json ? { response_format: { type: 'json_object' } } : {}),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) throw new Error(`LLM ${r.status}`);
  const d = await r.json();
  // Los modelos de razonamiento (deepseek-r1) devuelven su pensamiento entre <think>…</think>.
  return String(d.choices?.[0]?.message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

export function parseJsonLoose(s) {
  const m = String(s).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}
