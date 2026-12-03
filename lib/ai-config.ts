export const DEFAULT_XAI_MODEL = "grok-4.20-non-reasoning"

export function isAIConfigured(): boolean {
  return Boolean(process.env.XAI_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim())
}

export function getAIConfig() {
  const xaiKey = process.env.XAI_API_KEY?.trim()
  if (xaiKey) {
    return {
      apiKey: xaiKey,
      baseURL: "https://api.x.ai/v1" as const,
      model: process.env.XAI_MODEL?.trim() || DEFAULT_XAI_MODEL,
      provider: "xai" as const,
    }
  }

  const openaiKey = process.env.OPENAI_API_KEY?.trim()
  if (openaiKey) {
    return {
      apiKey: openaiKey,
      baseURL: undefined,
      model: process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
      provider: "openai" as const,
    }
  }

  throw new Error("No AI API key is configured. Set XAI_API_KEY in Vercel environment variables.")
}
