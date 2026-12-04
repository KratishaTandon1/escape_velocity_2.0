import { customAlphabet } from "nanoid";

// URL-safe unambiguous alphabet, 24 chars (>= 21 chars as required) for unguessable share tokens
const URL_SAFE_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-";
const generateNanoid24 = customAlphabet(URL_SAFE_ALPHABET, 24);
const generateId12 = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 12);

export function createShareToken(length = 24): string {
  const safeLen = Math.max(21, length);
  if (safeLen === 24) return generateNanoid24();
  return customAlphabet(URL_SAFE_ALPHABET, safeLen)();
}

export function createEntityId(prefix: string): string {
  return `${prefix}_${generateId12()}`;
}
