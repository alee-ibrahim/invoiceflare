/**
 * Secrets a business stores in D1 (its SMTP password): AES-GCM under a key
 * derived from the EMAIL_SECRETS_KEY Worker secret, bound to the business id
 * (additional data), so a value copied to another business does not open.
 * A database backup holds only the ciphertext.
 */
import { AppError } from "./errors"

const VERSION = "v1"

function b64url(bytes: Uint8Array): string {
  let binary = ""
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function fromB64url(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"))
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

async function keyFrom(secret: string): Promise<CryptoKey> {
  const material = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret.trim()))
  return crypto.subtle.importKey("raw", material, "AES-GCM", false, ["encrypt", "decrypt"])
}

export async function sealSecret(secret: string, bid: string, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(bid) },
    await keyFrom(secret),
    new TextEncoder().encode(plain)
  )
  return `${VERSION}.${b64url(iv)}.${b64url(new Uint8Array(data))}`
}

export async function openSecret(secret: string, bid: string, sealed: string): Promise<string> {
  const [version, iv, data] = sealed.split(".")
  if (version !== VERSION || !iv || !data) throw unreadable()
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromB64url(iv), additionalData: new TextEncoder().encode(bid) },
      await keyFrom(secret),
      fromB64url(data)
    )
    return new TextDecoder().decode(plain)
  } catch {
    throw unreadable()
  }
}

const unreadable = () =>
  new AppError(
    400,
    "EMAIL_NOT_CONFIGURED",
    "The stored SMTP password cannot be read with the current EMAIL_SECRETS_KEY. Enter it again in Settings."
  )
