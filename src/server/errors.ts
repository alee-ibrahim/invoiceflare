/** An error whose message is safe to show the caller. */
export class AppError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = "AppError"
    this.status = status
    this.code = code
  }
}

export const notFound = (what: string) => new AppError(404, "NOT_FOUND", `${what} does not exist.`)

export const invalid = (message: string) => new AppError(400, "INVALID", message)

export function errorResponse(error: unknown): Response {
  if (error instanceof AppError) {
    return Response.json(
      { error: { code: error.code, message: error.message } },
      { status: error.status, headers: { "Cache-Control": "no-store" } }
    )
  }
  console.error(error)
  return Response.json(
    { error: { code: "INTERNAL", message: "Something went wrong." } },
    { status: 500, headers: { "Cache-Control": "no-store" } }
  )
}
