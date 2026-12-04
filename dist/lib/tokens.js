"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createShareToken = createShareToken;
exports.createEntityId = createEntityId;
const nanoid_1 = require("nanoid");
// URL-safe unambiguous alphabet, 24 chars (>= 21 chars as required) for unguessable share tokens
const URL_SAFE_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-";
const generateNanoid24 = (0, nanoid_1.customAlphabet)(URL_SAFE_ALPHABET, 24);
const generateId12 = (0, nanoid_1.customAlphabet)("0123456789abcdefghijklmnopqrstuvwxyz", 12);
function createShareToken(length = 24) {
    const safeLen = Math.max(21, length);
    if (safeLen === 24)
        return generateNanoid24();
    return (0, nanoid_1.customAlphabet)(URL_SAFE_ALPHABET, safeLen)();
}
function createEntityId(prefix) {
    return `${prefix}_${generateId12()}`;
}
