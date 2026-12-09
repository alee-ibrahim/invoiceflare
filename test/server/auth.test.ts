import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose"
import { describe, expect, it } from "vite-plus/test"
import { authenticate } from "@/server/auth"
import { crossSiteRefusal } from "@/server/guards"

const TEAM = "myteam"
const AUD = "aud-tag"
const env = {
  ACCESS_TEAM: TEAM,
  ACCESS_AUD: AUD,
  CONSOLE_HOST: "invoices.example.com",
  DEV_ACCESS_EMAIL: "",
}

async function keys() {
  const { privateKey, publicKey } = await generateKeyPair("RS256")
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" }
  const sign = (claims: Record<string, unknown>, opts: { aud?: string; iss?: string } = {}) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(opts.iss ?? `https://${TEAM}.cloudflareaccess.com`)
      .setAudience(opts.aud ?? AUD)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey)
  return { sign, jwks: createLocalJWKSet({ keys: [jwk] }) }
}

const request = (headers: Record<string, string> = {}, url = "https://invoices.example.com/") =>
  new Request(url, { headers })

describe("authenticate", () => {
  it("accepts a valid Access JWT for a person, from the header or the cookie", async () => {
    const { sign, jwks } = await keys()
    const token = await sign({ sub: "user-1", email: "Me@Example.com" })
    await expect(
      authenticate(request({ "Cf-Access-Jwt-Assertion": token }), env, jwks)
    ).resolves.toEqual({
      email: "me@example.com",
    })
    await expect(
      authenticate(request({ Cookie: `a=b; CF_Authorization=${token}` }), env, jwks)
    ).resolves.toEqual({ email: "me@example.com" })
  })

  it("refuses the wrong audience, the wrong issuer, service tokens and no token", async () => {
    const { sign, jwks } = await keys()
    const cases = [
      await sign({ sub: "u", email: "a@b.c" }, { aud: "other" }),
      await sign({ sub: "u", email: "a@b.c" }, { iss: "https://evil.cloudflareaccess.com" }),
      await sign({ sub: "", common_name: "client-id" }),
    ]
    for (const token of cases) {
      await expect(
        authenticate(request({ "Cf-Access-Jwt-Assertion": token }), env, jwks)
      ).rejects.toThrow()
    }
    await expect(authenticate(request(), env, jwks)).rejects.toThrow(/No Cloudflare Access/)
  })

  it("fails closed when Access is not configured", async () => {
    await expect(authenticate(request(), { ACCESS_TEAM: "", ACCESS_AUD: "" })).rejects.toThrow(
      /must be set/
    )
  })

  it("honours the dev stand-in on localhost only", async () => {
    const dev = { ...env, DEV_ACCESS_EMAIL: "dev@example.com" }
    await expect(authenticate(request({}, "http://localhost:3000/"), dev)).resolves.toEqual({
      email: "dev@example.com",
    })
    await expect(authenticate(request({}, "https://invoices.example.com/"), dev)).rejects.toThrow()
  })
})

describe("crossSiteRefusal", () => {
  const url = new URL("https://invoices.example.com/_serverFn/abc")
  it("refuses cross-origin writes and server function calls without their header", () => {
    const post = (headers: Record<string, string>) =>
      crossSiteRefusal(new Request(url, { method: "POST", headers }), url)
    expect(post({ Origin: "https://evil.example", "x-tsr-serverfn": "true" })?.status).toBe(403)
    expect(post({ "Sec-Fetch-Site": "cross-site", "x-tsr-serverfn": "true" })?.status).toBe(403)
    expect(post({ Origin: url.origin })?.status).toBe(403)
    expect(post({ Origin: url.origin, "x-tsr-serverfn": "true" })).toBeNull()
  })
})
