/**
 * The customer's details as printed under their name on a document: one place
 * for the PDF, the shared page and the in-app view. Their TIN identifies the
 * customer and is no GST charge, so it shows whether or not the business is
 * GST-registered (src/lib/gst.ts is about the business's own).
 */
export interface Party {
  name: string
  address: string
  /** The person at the customer. */
  contact: string
  phone: string
  email: string
  tin: string
}

/** The customer as frozen with a document. */
export const documentParty = (doc: {
  customerName: string
  customerAddress: string
  customerContact: string
  customerPhone: string
  customerEmail: string
  customerTin: string
}): Party => ({
  name: doc.customerName,
  address: doc.customerAddress,
  contact: doc.customerContact,
  phone: doc.customerPhone,
  email: doc.customerEmail,
  tin: doc.customerTin,
})

const same = (a: string, b: string) => {
  const plain = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase()
  return plain(a) === plain(b)
}

/** The address lines worth printing under `name`: blank lines and lines that only repeat the name are left out. */
export function addressLines(name: string, address: string): Array<string> {
  return address
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !same(l, name))
}

/** Address, contact, phone, email and TIN, a line each; what is not filled in is left out. */
export function partyLines(party: Party): Array<string> {
  return [
    ...addressLines(party.name, party.address),
    party.contact && !same(party.contact, party.name) ? `Attn: ${party.contact}` : "",
    party.phone ? `Phone: ${party.phone}` : "",
    party.email,
    party.tin ? `TIN: ${party.tin}` : "",
  ].filter(Boolean)
}
