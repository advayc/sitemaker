import "server-only"

import OpenAI from "openai"
import { zodTextFormat } from "openai/helpers/zod"
import type { ProfileData } from "@/types/profile"
import { ProfileSchema, normalizeProfile } from "@/lib/profile-schema"

type ChatMessage = OpenAI.Chat.ChatCompletionMessageParam
type ResponseInput = OpenAI.Responses.ResponseInput

const SYSTEM_PROMPT = `You extract structured professional profile data from resumes, CVs, LinkedIn PDF exports, and similar documents.

Rules:
- Use only facts present in the source. Do not invent jobs, schools, dates, or projects.
- If a field is missing, use an empty string or an empty array.
- Dates must use "Mon YYYY" (example: Jan 2024). Use "Present" for current roles.
- Keep skills to at most 10 high-impact items, ordered by relevance.
- Summary must be exactly two polished sentences.
- URLs must be absolute https links, or an empty string.
- Infer a well-known company or school website only when the name is unambiguous.`

let cachedClient: OpenAI | null = null
let cachedSignature = ""

function getAIConfig() {
  const xaiKey = process.env.XAI_API_KEY?.trim()
  if (xaiKey) {
    return {
      apiKey: xaiKey,
      baseURL: "https://api.x.ai/v1",
      model: process.env.XAI_MODEL?.trim() || "grok-4.7",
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

export function isAIConfigured(): boolean {
  return Boolean(process.env.XAI_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim())
}

function getClient(): { client: OpenAI; model: string } {
  const config = getAIConfig()
  const signature = `${config.provider}:${config.baseURL || "openai"}`
  if (!cachedClient || cachedSignature !== signature) {
    cachedClient = new OpenAI({
      apiKey: config.apiKey,
      baseURL: config.baseURL,
      timeout: 90_000,
    })
    cachedSignature = signature
  }
  return { client: cachedClient, model: config.model }
}

function extractJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    /* continue */
  }

  const stripped = raw.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim()
  try {
    return JSON.parse(stripped)
  } catch {
    /* continue */
  }

  const jsonMatch = stripped.match(/{[\s\S]*}/)
  if (jsonMatch) {
    try {
      return JSON.parse(jsonMatch[0])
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
    temperature: 0.1,
    response_format: { type: "json_object" },
  })

  const content = completion.choices?.[0]?.message?.content
  if (!content) {
    throw new Error("The AI returned an empty response. Please try again.")
  }
  return normalizeProfile(extractJson(content))
}

async function parseStructured(input: ResponseInput, fallbackMessages: ChatMessage[]): Promise<ProfileData> {
  const { client, model } = getClient()

  try {
    const response = await client.responses.parse({
      model,
      input,
      text: { format: zodTextFormat(ProfileSchema, "profile") },
    })
    if (response.output_parsed) {
      return normalizeProfile(response.output_parsed)
    }
    if (response.output_text) {
      return normalizeProfile(extractJson(response.output_text))
    }
  } catch (error) {
    console.error("Structured parse failed, falling back to JSON chat:", error)
  }

  return parseWithChat(fallbackMessages)
}

export async function parseProfileFromText(content: string, fileType: string): Promise<ProfileData> {
  if (!content.trim()) {
    throw new Error("No readable text was found in that file.")
  }

  const userText = `Source type: ${fileType}.\n\nExtract the professional profile from this content. Do not invent details.\n\n${content}`
  const input: ResponseInput = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: userText },
  ]
  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: userText },
  ]

  try {
    return await parseStructured(input, messages)
  } catch (error) {
    throw toUserError(error)
  }
}

export async function parseProfileFromImage(base64Data: string, mimeType: string, fileType: string): Promise<ProfileData> {
  if (!base64Data) {
    throw new Error("No image data was provided.")
  }

  const dataUrl = `data:${mimeType};base64,${base64Data}`
  const instruction =
    `The attached ${fileType} image is a resume or professional profile. Transcribe the visible text and extract a profile. Use empty strings for missing fields. Do not invent jobs or schools.`

  const input: ResponseInput = [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        { type: "input_text", text: instruction },
        { type: "input_image", image_url: dataUrl, detail: "high" },
      ],
    },
  ]

  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        { type: "text", text: instruction },
        { type: "image_url", image_url: { url: dataUrl } },
      ],
    },
  ]

  try {
    return await parseStructured(input, messages)
  } catch (error) {
    throw toUserError(error)
  }
}
