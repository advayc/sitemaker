import type { ProfileData } from "@/types/profile"

export const MAX_FILE_BYTES = 4 * 1024 * 1024

export type ParseProgress = {
  progress: number
  message: string
}

type StreamEvent = {
  status?: string
  progress?: number
  message?: string
  error?: string
  profile?: ProfileData
}

/**
 * Upload a resume to the parse API and return structured profile data.
 */
export async function parseFile(
  file: File,
  onProgress?: (update: ParseProgress) => void,
): Promise<ProfileData> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error("That file is too large. Please upload a resume under 4 MB.")
  }

  const form = new FormData()
  form.append("file", file)

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 120_000)

  try {
    const response = await fetch("/api/parse", {
      method: "POST",
      body: form,
      signal: controller.signal,
    })

    const contentType = response.headers.get("content-type") || ""

    if (contentType.includes("application/json")) {
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(payload.error || `Failed to parse file (${response.status})`)
      }
      if (!payload.profile) {
        throw new Error("The server did not return a profile.")
      }
      onProgress?.({ progress: 100, message: "Done" })
      return payload.profile as ProfileData
    }

    if (!response.body) {
      throw new Error(response.ok ? "Empty response from parser" : `Failed to parse file (${response.status})`)
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ""
    let profile: ProfileData | null = null
    let lastError: string | null = null

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split("\n")
      buffer = lines.pop() || ""

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed) continue
        let event: StreamEvent
        try {
          event = JSON.parse(trimmed) as StreamEvent
        } catch {
          continue
        }
        if (event.message) {
          onProgress?.({
            progress: typeof event.progress === "number" ? event.progress : 0,
            message: event.message,
          })
        }
        if (event.status === "done" && event.profile) {
          profile = event.profile
        }
        if (event.status === "error" && event.error) {
          lastError = event.error
        }
      }
    }

    if (lastError) throw new Error(lastError)
    if (!response.ok) {
      throw new Error(`Failed to parse file (${response.status})`)
    }
    if (!profile) {
      throw new Error("Failed to parse file. Please try again.")
    }
    return profile
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("Parsing took too long. Try a shorter PDF or a DOCX/TXT export.")
    }
    throw error
  } finally {
    clearTimeout(timeout)
  }
}
