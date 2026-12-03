import { Buffer } from "node:buffer"
import { NextResponse } from "next/server"
import { isAIConfigured } from "@/lib/ai-config"
import { clientIp, rateLimit } from "@/lib/rate-limit"
import type { ProfileData } from "@/types/profile"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

function jsonError(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status })
}

export async function GET() {
  return NextResponse.json({ configured: isAIConfigured() })
}

export async function POST(request: Request) {
  if (!isAIConfigured()) {
    return jsonError("AI is not configured. Set XAI_API_KEY in Vercel environment variables.", 500)
  }

  const ip = clientIp(request)
  const limit = rateLimit(ip)
  if (!limit.ok) {
    return jsonError("Too many uploads from this network. Please wait and try again.", 429, {
      retryAfterSec: limit.retryAfterSec,
    })
  }

  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`))
      }

      try {
        const { extractResume, MAX_FILE_BYTES } = await import("@/lib/extract-text")
        const { parseProfileFromImage, parseProfileFromText } = await import("@/lib/ai-parser")
        send({ status: "uploading", progress: 12, message: "Receiving your file..." })

        const contentType = request.headers.get("content-type") || ""
        let buffer: Buffer
        let filename: string
        let mimeType: string

        if (contentType.includes("multipart/form-data")) {
          const form = await request.formData()
          const file = form.get("file")
          if (!(file instanceof File)) {
            throw new Error("Please attach a resume file.")
          }
          filename = file.name || "resume"
          mimeType = file.type || ""
          if (file.size > MAX_FILE_BYTES) {
            throw new Error("That file is too large. Please upload a resume under 4 MB.")
          }
          buffer = Buffer.from(await file.arrayBuffer())
        } else {
          const body = (await request.json()) as {
            content?: string
            base64Data?: string
            mimeType?: string
            fileType?: string
            linkedinUrl?: string
          }
          if (body.linkedinUrl) {
            throw new Error("Paste a LinkedIn PDF instead of a profile URL. Open LinkedIn → Resources → Save to PDF.")
          }
          if (body.content) {
            send({ status: "parsing", progress: 55, message: "Building your site from the text..." })
            const profile = await parseProfileFromText(body.content, body.fileType || "text file")
            send({ status: "done", progress: 100, message: "Done", profile })
            controller.close()
            return
          }
          if (!body.base64Data) {
            throw new Error("Please attach a resume file.")
          }
          filename = body.fileType || "resume"
          mimeType = body.mimeType || ""
          buffer = Buffer.from(body.base64Data, "base64")
          if (buffer.byteLength > MAX_FILE_BYTES) {
            throw new Error("That file is too large. Please upload a resume under 4 MB.")
          }
        }

        send({ status: "extracting", progress: 32, message: "Reading your resume..." })
        const extracted = await extractResume(buffer, filename, mimeType)

        let profile: ProfileData
        if (extracted.kind === "profile") {
          send({ status: "parsing", progress: 80, message: "Using the structured profile in your file..." })
          profile = extracted.profile
        } else if (extracted.kind === "image") {
          send({ status: "parsing", progress: 58, message: "Reading the resume image..." })
          profile = await parseProfileFromImage(extracted.base64, extracted.mimeType, filename)
        } else {
          send({ status: "parsing", progress: 58, message: "Extracting your experience..." })
          profile = await parseProfileFromText(extracted.text, filename)
        }

        if (!profile.name || profile.name === "Unknown") {
          throw new Error("Could not find a name on that resume. Try a clearer PDF or DOCX export.")
        }

        send({ status: "done", progress: 100, message: "Done", profile })
      } catch (error) {
        console.error("Resume parse failed:", error)
        const message = error instanceof Error ? error.message : "Failed to parse file"
        send({ status: "error", error: message })
      } finally {
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
    },
  })
}
