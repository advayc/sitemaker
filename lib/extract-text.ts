import "server-only"

import { Buffer } from "node:buffer"
import type { ProfileData } from "@/types/profile"
import { looksLikeProfile, normalizeProfile } from "@/lib/profile-schema"

export const MAX_FILE_BYTES = 4 * 1024 * 1024
const MAX_TEXT_CHARS = 12_000
const MAX_PDF_PAGES = 4

export type FileKind = "pdf" | "docx" | "doc" | "text" | "json" | "xml" | "image" | "unknown"

export type ExtractedResume =
  | { kind: "text"; text: string; source: FileKind }
  | { kind: "image"; mimeType: string; base64: string }
  | { kind: "profile"; profile: ProfileData }

const IMAGE_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  ico: "image/x-icon",
}

export function detectKind(buffer: Buffer, filename: string, mimeType: string): FileKind {
  const name = filename.toLowerCase()
  const mime = (mimeType || "").toLowerCase()
  const header = buffer.subarray(0, 12)

  if (header.subarray(0, 4).toString("latin1") === "%PDF") return "pdf"
  if (header[0] === 0xff && header[1] === 0xd8) return "image"
  if (header[0] === 0x89 && header.subarray(1, 4).toString("latin1") === "PNG") return "image"
  if (header.subarray(0, 4).toString("latin1") === "RIFF" && header.subarray(8, 12).toString("latin1") === "WEBP") {
    return "image"
  }
  if (header[0] === 0x00 && header[1] === 0x00 && header[2] === 0x01 && header[3] === 0x00) return "image"
  if (header[0] === 0x50 && header[1] === 0x4b) {
    if (name.endsWith(".docx") || mime.includes("wordprocessingml")) return "docx"
  }

  if (name.endsWith(".pdf") || mime === "application/pdf") return "pdf"
  if (name.endsWith(".docx") || mime.includes("wordprocessingml")) return "docx"
  if (name.endsWith(".doc") || mime === "application/msword") return "doc"
  if (name.endsWith(".json") || mime === "application/json") return "json"
  if (name.endsWith(".xml") || mime.includes("xml")) return "xml"
  if (name.endsWith(".txt") || name.endsWith(".md") || mime.startsWith("text/")) return "text"
  if (mime.startsWith("image/") || Object.keys(IMAGE_MIME).some((ext) => name.endsWith(`.${ext}`))) return "image"
  return "unknown"
}

function clipText(text: string): string {
  const cleaned = text
    .replace(/\u0000/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
  if (cleaned.length <= MAX_TEXT_CHARS) return cleaned
  return `${cleaned.slice(0, MAX_TEXT_CHARS)}\n[Content truncated]`
}

async function extractPdf(buffer: Buffer): Promise<string> {
  const { extractText } = await import("unpdf")
  const result = await extractText(new Uint8Array(buffer), { mergePages: false })
  const pages = Array.isArray(result.text) ? result.text : [result.text]
  return clipText(pages.slice(0, MAX_PDF_PAGES).join("\n"))
}

function imageMime(filename: string, mimeType: string): string {
  const mime = (mimeType || "").toLowerCase()
  if (mime === "image/jpeg" || mime === "image/png" || mime === "image/webp" || mime === "image/x-icon") {
    return mime
  }
  const ext = filename.toLowerCase().split(".").pop() || ""
  return IMAGE_MIME[ext] || ""
}

export async function extractResume(buffer: Buffer, filename: string, mimeType: string): Promise<ExtractedResume> {
  const kind = detectKind(buffer, filename, mimeType)

  if (kind === "doc") {
    throw new Error("Microsoft Word .doc files are not supported. Save the resume as PDF or DOCX and try again.")
  }

  if (kind === "unknown") {
    throw new Error("Unsupported file type. Upload a PDF, DOCX, PNG, JPEG, WebP, TXT, JSON, or XML resume.")
  }

  if (kind === "image") {
    const resolvedMime = imageMime(filename, mimeType)
    if (!resolvedMime) {
      throw new Error("That image format is not supported. Upload a PNG, JPEG, or WebP image.")
    }
    return {
      kind: "image",
      mimeType: resolvedMime,
      base64: buffer.toString("base64"),
    }
  }

  if (kind === "pdf") {
    const text = await extractPdf(buffer)
    if (!text || text.replace(/\s+/g, "").length < 20) {
      throw new Error(
        "This PDF has almost no selectable text. Export it as a text-based PDF (LinkedIn: Resources → Save to PDF) and try again.",
      )
    }
    return { kind: "text", text, source: "pdf" }
  }

  if (kind === "docx") {
    const { extractRawText } = await import("mammoth")
    const { value } = await extractRawText({ buffer })
    const text = clipText(value || "")
    if (!text) {
      throw new Error("Unable to read that Word document. Make sure it contains selectable text.")
    }
    return { kind: "text", text, source: "docx" }
  }

  const raw = buffer.toString("utf8")

  if (kind === "json") {
    try {
      const parsed = JSON.parse(raw)
      if (looksLikeProfile(parsed)) {
        return { kind: "profile", profile: normalizeProfile(parsed) }
      }
      return { kind: "text", text: clipText(JSON.stringify(parsed, null, 2)), source: "json" }
    } catch {
      throw new Error("That JSON file is invalid. Check the file and try again.")
    }
  }

  if (kind === "xml") {
    const text = clipText(raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "))
    if (!text) {
      throw new Error("That XML file did not contain readable text.")
    }
    return { kind: "text", text, source: "xml" }
  }

  const text = clipText(raw)
  if (!text) {
    throw new Error("That file is empty.")
  }
  return { kind: "text", text, source: "text" }
}
