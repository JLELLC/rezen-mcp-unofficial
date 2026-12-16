import assert from "node:assert/strict";
import { test } from "node:test";
import { redact } from "../lib/redact.js";

// A made-up reZEN-style answer holding every kind of private detail the connector must not pass on.
const sample = {
  id: "tx-1",
  code: "ABC-123",
  address: { street: "100 Listing Ln", city: "Brandon", state: "MS", zip: "39042" }, // property: kept
  salePrice: { amount: 350000 },
  participants: [
    {
      firstName: "Pat",
      lastName: "Buyer",
      emailAddress: "pat@example.com",
      address: "9 Home St, Pearl MS", // a person's home address: removed
      dateOfBirth: "1980-01-01",
      emergencyContact: { name: "Kim", phone: "555-0100" },
      driversLicenseNumber: "D1234567",
      idImagePath: "s3://ids/pat.png",
      ssn: "123-45-6789",
    },
  ],
  agent: {
    firstName: "Jo",
    lastName: "Agent",
    birthDate: "1990-05-21",
    homeAddress: { street: "1 Private Rd" },
    mailingAddress: "PO Box 1",
    ein: "12-3456789",
    taxId: "987654321",
    licenseImages: ["s3://lic/front.png"],
    licenses: [{ number: "S-12345", state: "MS" }], // real estate license: kept
  },
  bankAccounts: [{ accountNumber: "000111222333", routingNumber: "065000090" }],
  trustAccountNumber: "TA-99887766",
  commissionAccountNumber: "CA-11223344",
  payoutDetails: { routing: "065000090" },
  signingToken: "tok_abc",
  docusignSigningUrl: "https://sign.example/abc",
  stripeCustomerId: "cus_ABC123",
  lastChargeId: "ch_DEF456",
  icaSignatureDate: "2024-01-01",
  loiSignedName: "Jo Agent",
  agreementSignature: { image: "sig.png" },
  applications: [{ ssnLast4: "6789", phone: "555-0199" }],
  msDynamicsVendorNumber: "V-778899",
  vendorNumber: "V-112233",
  revShareStatus: "ACTIVE",
  notes: "Seller EIN is 12-3456789 and SSN 123-45-6789.",
};

const out = JSON.stringify(redact(sample));

test("keeps the deal details that matter", () => {
  for (const kept of ["100 Listing Ln", "Brandon", "350000", "ABC-123", "Pat", "pat@example.com", "S-12345"]) {
    assert.ok(out.includes(kept), `expected to keep ${kept}`);
  }
});

test("removes birth dates, home addresses, emergency contacts and id images", () => {
  for (const gone of ["1980-01-01", "1990-05-21", "9 Home St", "1 Private Rd", "PO Box 1", "Kim", "555-0100", "D1234567", "s3://ids", "s3://lic"]) {
    assert.ok(!out.includes(gone), `leaked ${gone}`);
  }
});

test("removes bank, routing, trust and commission account numbers", () => {
  for (const gone of ["000111222333", "065000090", "TA-99887766", "CA-11223344"]) {
    assert.ok(!out.includes(gone), `leaked ${gone}`);
  }
});

test("removes signing tokens and links", () => {
  for (const gone of ["tok_abc", "sign.example"]) assert.ok(!out.includes(gone), `leaked ${gone}`);
});

test("masks tax ids and account numbers to the last 4, even inside text", () => {
  for (const gone of ["12-3456789", "123-45-6789", "987654321", "3456789", "000111222333", "065000090"]) assert.ok(!out.includes(gone), `leaked ${gone}`);
  for (const kept of ["****6789", "****4321", "****2333", "****0090"]) assert.ok(out.includes(kept), `expected ${kept}`);
});

test("shows payout, payment and deposit amounts, and never credentials", () => {
  const record = {
    id: "tx-2",
    myNetPayout: { amount: 4200 },
    paymentType: "CREDIT_CARD",
    taxWithheld: true,
    moneyTransfers: [{ amount: 99 }],
    bank: { name: "First Bank", accountNumber: "000111222333" },
    apiKey: "SHOULD_NOT_SHOW",
    keyValue: "ALSO_NOT",
    birthDate: "1980-01-01",
  };
  const o = JSON.stringify(redact(record));
  for (const kept of ["4200", "CREDIT_CARD", "taxWithheld", "99", "First Bank", "****2333"]) assert.ok(o.includes(kept), `expected to keep ${kept}`);
  for (const gone of ["000111222333", "SHOULD_NOT_SHOW", "ALSO_NOT", "1980-01-01"]) assert.ok(!o.includes(gone), `leaked ${gone}`);

  // With the filter off, everything but credentials is shown in full.
  process.env.REZEN_PRIVACY_FILTER = "off";
  const raw = JSON.stringify(redact(record));
  delete process.env.REZEN_PRIVACY_FILTER;
  for (const kept of ["000111222333", "1980-01-01"]) assert.ok(raw.includes(kept), `expected ${kept} with the filter off`);
  for (const gone of ["SHOULD_NOT_SHOW", "ALSO_NOT"]) assert.ok(!raw.includes(gone), `leaked ${gone} with the filter off`);
});

test("removes Stripe ids, signature fields, applications and vendor numbers", () => {
  for (const gone of ["cus_ABC123", "ch_DEF456", "2024-01-01", "Jo Agent\"", "sig.png", "555-0199", "V-778899", "V-112233"]) {
    assert.ok(!out.includes(gone), `leaked ${gone}`);
  }
});
