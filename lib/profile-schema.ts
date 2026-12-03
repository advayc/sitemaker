import { z } from "zod"
import type { ProfileData } from "@/types/profile"

const ExperienceSchema = z.object({
  company: z.string().describe("Company or organization name"),
  position: z.string().describe("Job title"),
  startDate: z.string().describe("Start date as Mon YYYY, for example Jan 2024"),
  endDate: z.string().describe("End date as Mon YYYY, or Present"),
  description: z.string().describe("Responsibilities and measurable impact"),
  companyUrl: z.string().describe("https company URL, or empty string"),
})

const EducationSchema = z.object({
  institution: z.string().describe("School or university name"),
  degree: z.string().describe("Degree type, for example B.S. or Diploma"),
  field: z.string().describe("Field of study"),
  startDate: z.string().describe("Start date as Mon YYYY"),
  endDate: z.string().describe("End date as Mon YYYY, or Present"),
  institutionUrl: z.string().describe("https institution URL, or empty string"),
})

const ProjectSchema = z.object({
  name: z.string().describe("Project name"),
  description: z.string().describe("What the project does and the outcome"),
  technologies: z.array(z.string()).describe("Key technologies used"),
  url: z.string().describe("Live https URL, or empty string"),
  githubUrl: z.string().describe("GitHub https URL, or empty string"),
})

const SocialLinkSchema = z.object({
  platform: z.string().describe("Platform name such as LinkedIn, GitHub, X, or Website"),
  url: z.string().describe("https profile URL"),
  username: z.string().describe("Handle or username without the URL"),
})

export const ProfileSchema = z.object({
  name: z.string().describe("Full name"),
  title: z.string().describe("Current professional title"),
  email: z.string().describe("Email address, or empty string"),
  phone: z.string().describe("Phone number, or empty string"),
  location: z.string().describe("City and region"),
  summary: z
    .string()
    .describe("Exactly two sentences: current role and expertise, then goals or impact"),
  experience: z.array(ExperienceSchema).describe("Work history, most recent first"),
  education: z.array(EducationSchema).describe("Education history, most recent first"),
  skills: z.array(z.string()).describe("Up to 10 high-impact skills, most relevant first"),
  projects: z.array(ProjectSchema).describe("Notable projects"),
  socialLinks: z.array(SocialLinkSchema).describe("Public professional profiles"),
})

export type ParsedProfile = z.infer<typeof ProfileSchema>

function asString(value: unknown): string {
  if (typeof value === "string") return value.trim()
  if (typeof value === "number") return String(value)
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>
    const nested = record.name ?? record.title ?? record.value
    if (typeof nested === "string") return nested.trim()
  }
  return ""
}

function asUrl(value: unknown): string | undefined {
  const raw = asString(value)
  if (!raw) return undefined
  if (/^https?:\/\//i.test(raw)) return raw
  if (/^[\w.-]+\.[a-z]{2,}([/:].*)?$/i.test(raw)) return `https://${raw}`
  return undefined
}

export function normalizeProfile(parsed: unknown): ProfileData {
  const data = (parsed && typeof parsed === "object" ? parsed : {}) as Record<string, unknown>
  const skillsRaw = Array.isArray(data.skills) ? data.skills : []
  const projectsRaw = Array.isArray(data.projects) ? data.projects : []
  const experienceRaw = Array.isArray(data.experience) ? data.experience : []
  const educationRaw = Array.isArray(data.education) ? data.education : []
  const socialRaw = Array.isArray(data.socialLinks) ? data.socialLinks : []

  return {
    name: asString(data.name) || "Unknown",
    title: asString(data.title),
    email: asString(data.email),
    phone: asString(data.phone) || undefined,
    location: asString(data.location),
    summary: asString(data.summary),
    experience: experienceRaw.map((item) => {
      const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>
      return {
        company: asString(row.company),
        position: asString(row.position),
        startDate: asString(row.startDate),
        endDate: asString(row.endDate),
        description: asString(row.description),
        companyUrl: asUrl(row.companyUrl),
      }
    }),
    education: educationRaw.map((item) => {
      const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>
      return {
        institution: asString(row.institution),
        degree: asString(row.degree),
        field: asString(row.field),
        startDate: asString(row.startDate),
        endDate: asString(row.endDate),
        institutionUrl: asUrl(row.institutionUrl),
      }
    }),
    skills: skillsRaw
      .map((skill) => asString(skill))
      .filter(Boolean)
      .slice(0, 10),
    projects: projectsRaw.map((item) => {
      const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>
      const technologies = Array.isArray(row.technologies)
        ? row.technologies.map((tech) => asString(tech)).filter(Boolean)
        : []
      return {
        name: asString(row.name),
        description: asString(row.description),
        technologies,
        url: asUrl(row.url),
        githubUrl: asUrl(row.githubUrl),
      }
    }),
    socialLinks: socialRaw
      .map((item) => {
        const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>
        const url = asUrl(row.url)
        if (!url) return null
        return {
          platform: asString(row.platform) || "Website",
          url,
          username: asString(row.username),
        }
      })
      .filter((item): item is NonNullable<typeof item> => item !== null),
  }
}

export function looksLikeProfile(value: unknown): boolean {
  if (!value || typeof value !== "object") return false
  const data = value as Record<string, unknown>
  return Boolean(asString(data.name)) && (Array.isArray(data.experience) || Array.isArray(data.skills))
}
