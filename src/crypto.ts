const textEncoder = new TextEncoder();

const RECOVERY_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const RECOVERY_CODE_LENGTH = 6;

// A power-of-two alphabet that evenly divides 256 guarantees `byte % length` has zero modulo bias.
if (RECOVERY_CODE_ALPHABET.length !== 32 || 256 % RECOVERY_CODE_ALPHABET.length !== 0) {
  throw new Error("StoneGate: recovery code alphabet must contain exactly 32 characters");
}

export function generateSalt(): Uint8Array {
  return window.crypto.getRandomValues(new Uint8Array(16));
}

/** Encodes exactly the bytes visible through the view (respects byteOffset / byteLength). */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function hashPassword(password: string, saltBytes: Uint8Array): Promise<string> {
  // Normalize to Unicode NFC (canonical composition) so cross-OS sync (e.g. macOS/iOS NFD vs
  // Windows/Linux NFC for accented/Arabic/Korean characters) always derives identical bytes.
  // Printable ASCII strings are already in NFC, so existing ASCII hashes remain byte-for-byte identical.
  const canonicalPassword = password.normalize("NFC");
  const keyMaterial = await window.crypto.subtle.importKey(
    "raw",
    textEncoder.encode(canonicalPassword),
    { name: "PBKDF2" },
    false,
    ["deriveBits", "deriveKey"]
  );

  const derivedBits = await window.crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations: 200000,
      hash: "SHA-256",
    },
    keyMaterial,
    256 // 32 bytes
  );

  return bytesToBase64(new Uint8Array(derivedBits));
}

export async function verifyPassword(guess: string, storedHashBase64: string, storedSaltBase64: string): Promise<boolean> {
  const saltBytes = base64ToBytes(storedSaltBase64);
  const guessHashBase64 = await hashPassword(guess, saltBytes);

  if (guessHashBase64.length !== storedHashBase64.length) {
    return false;
  }

  // Constant-time comparison (no early exit).
  let diff = 0;
  for (let i = 0; i < storedHashBase64.length; i++) {
    diff |= guessHashBase64.charCodeAt(i) ^ storedHashBase64.charCodeAt(i);
  }
  return diff === 0;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  return bytesToBase64(bytes);
}

export function generateRecoveryCode(): string {
  const randomValues = new Uint8Array(RECOVERY_CODE_LENGTH);
  window.crypto.getRandomValues(randomValues);
  let code = "";
  for (let i = 0; i < RECOVERY_CODE_LENGTH; i++) {
    code += RECOVERY_CODE_ALPHABET[randomValues[i] % RECOVERY_CODE_ALPHABET.length];
  }
  return code;
}
