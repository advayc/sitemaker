import "server-only"

import OpenAI from "openai"
import type { ProfileData } from "@/types/profile"
import { getAIConfig } from "@/lib/ai-config"
import { normalizeProfile } from "@/lib/profile-schema"

type ChatMessage = OpenAI.Chat.ChatCompletionMessageParam

const MAX_RESUME_CHARS = 12_000
const MAX_OUTPUT_TOKENS = 2_000

const SYSTEM_PROMPT = `Extract a professional profile as compact JSON. Facts from the source only. Empty string or [] if missing. Dates: "Mon YYYY" or "Present". Skills: max 8. Summary: two short sentences. URLs: https or "". Never invent jobs, schools, or links.
Each description is ONE short sentence (max 160 characters). Do not copy every bullet. Max 4 jobs, 2 schools, 3 projects.

Keys: name, title, email, phone, location, summary, experience[{company,position,startDate,endDate,description,companyUrl}], education[{institution,degree,field,startDate,endDate,institutionUrl}], skills[], projects[{name,description,technologies[],url,githubUrl}], socialLinks[{platform,url,username}]`

let cachedClient: OpenAI | null = null
let cachedSignature = ""

function getClient(): { client: OpenAI; model: string } {
  const config = getAIConfig()
  const signature = `${config.provider}:${config.baseURL || "openai"}:${config.model}`
  if (!cachedClient || cachedSignature !== signature) {
    cachedClient = new OpenAI({
      apiKey: config.apiKey,
      baseURL: config.baseURL,
      timeout: 20_000,
      maxRetries: 0,
    })
    cachedSignature = signature
  }
  return { client: cachedClient, model: config.model }
}

function clipResume(content: string): string {
  const cleaned = content.replace(/\u0000/g, "").replace(/\n{3,}/g, "\n\n").trim()
  if (cleaned.length <= MAX_RESUME_CHARS) return cleaned
  return `${cleaned.slice(0, MAX_RESUME_CHARS)}\n[truncated]`
}

function closeTruncatedJson(text: string): string {
  let inString = false
  let escape = false
  const stack: string[] = []

  for (const ch of text) {
    if (inString) {
      if (escape) {
        escape = false
        continue
      }
      if (ch === "\\") {
        escape = true
        continue
      }
      if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === "{") stack.push("}")
    else if (ch === "[") stack.push("]")
    else if (ch === "}" || ch === "]") stack.pop()
  }

  let suffix = ""
  if (escape) suffix += " "
  if (inString) suffix += '"'
  while (stack.length) suffix += stack.pop()
  return text + suffix
}

function extractJson(raw: string): unknown {
  const candidates = [raw]
  const stripped = raw.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim()
  if (stripped !== raw) candidates.push(stripped)
  const start = stripped.indexOf("{")
  if (start > 0) candidates.push(stripped.slice(start))

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate)
    } catch {
      /* continue */
    }
  }

  for (const candidate of candidates) {
    const closed = closeTruncatedJson(candidate.trim())
    try {
      return JSON.parse(closed)
    } catch {
      /* continue */
    }
  }

  throw new Error("The model returned data that could not be parsed. Please try again.")
}

function toUserError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error)
  if (/API key is not configured/i.test(message)) return error instanceof Error ? error : new Error(message)
  if (/401|unauthorized|invalid api key|incorrect api key/i.test(message)) {
    return new Error("The AI API key was rejected. Check XAI_API_KEY in your Vercel project settings.")
  }
  if (/429|rate limit/i.test(message)) {
    return new Error("The AI provider is rate limiting requests. Wait a minute and try again.")
  }
  if (/timeout|timed out|ETIMEDOUT/i.test(message)) {
    return new Error("Parsing took too long. Try a shorter PDF, or export the resume as DOCX or TXT.")
  }
  if (error instanceof Error) return error
  return new Error("Failed to parse this resume. Please try another file.")
}

async function parseWithChat(messages: ChatMessage[]): Promise<ProfileData> {
  const { client, model } = getClient()
  const completion = await client.chat.completions.create({
    model,
    messages,
    temperature: 0,
    max_tokens: MAX_OUTPUT_TOKENS,
    response_format: { type: "json_object" },
  })

  const content = completion.choices?.[0]?.message?.content
  if (!content) {
    throw new Error("The AI returned an empty response. Please try again.")
  }
  return normalizeProfile(extractJson(content))
}

export async function parseProfileFromText(content: string, fileType: string): Promise<ProfileData> {
  const clipped = clipResume(content)
  if (!clipped) {
    throw new Error("No readable text was found in that file.")
  }

  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: `Source: ${fileType}\n\n${clipped}` },
  ]

  try {
    return await parseWithChat(messages)
  } catch (error) {
    throw toUserError(error)
  }
}

export async function parseProfileFromImage(base64Data: string, mimeType: string, fileType: string): Promise<ProfileData> {
  if (!base64Data) {
    throw new Error("No image data was provided.")
  }

  const dataUrl = `data:${mimeType};base64,${base64Data}`
  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        {
          type: "text",
          text: `The attached ${fileType} image is a resume. Transcribe visible text and extract a profile. Empty strings for missing fields. Do not invent jobs or schools.`,
        },
        { type: "image_url", image_url: { url: dataUrl, detail: "low" } },
      ],
    },
  ]

  try {
    return await parseWithChat(messages)
  } catch (error) {
    throw toUserError(error)
  }
}
