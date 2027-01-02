import { test } from "node:test";
import assert from "node:assert/strict";
import { openFaces, sealFaces } from "./face-crypto.ts";

const faces = [0.1, -0.2].map((n) => Array.from({ length: 128 }, (_, i) => n + i / 1000));

test("faces come back as they went in, for the right person and secret only", () => {
  const before = process.env.BETTER_AUTH_SECRET;
  try {
    process.env.BETTER_AUTH_SECRET = "one-secret-0123456789";
    const sealed = sealFaces(faces, "rahim");
    const opened = openFaces(sealed, "rahim");
    assert.equal(opened?.length, 2);
    assert.ok(Math.abs(opened![1][127] - faces[1][127]) < 1e-6);
    assert.equal(openFaces(sealed, "karim"), null);
    assert.notDeepEqual(sealFaces(faces, "rahim"), sealed);
    const changed = sealed.slice();
    changed[40] ^= 1;
    assert.equal(openFaces(changed, "rahim"), null);
    process.env.BETTER_AUTH_SECRET = "another-secret-012345";
    assert.equal(openFaces(sealed, "rahim"), null);
  } finally {
    if (before === undefined) delete process.env.BETTER_AUTH_SECRET;
    else process.env.BETTER_AUTH_SECRET = before;
  }
});
