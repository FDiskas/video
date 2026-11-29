export const MIN_PASSWORD_LENGTH = 12;
const MIN_DISTINCT_CHARACTERS = 6;

const COMMON_PASSWORDS = new Set([
  "123456789012",
  "qwertyuiopas",
  "password1234",
  "passwordpassword",
  "slaptazodis1",
  "slaptazodis123",
  "iloveyou1234",
  "aaaaaaaaaaaa",
]);

/**
 * The server holds the salt and the encrypted metadata of every encrypted video, so a weak
 * password can be guessed offline. Long and varied passwords make that too slow.
 */
export function isStrongEnoughPassword(password: string): boolean {
  if (password.length < MIN_PASSWORD_LENGTH) return false;
  if (new Set(password).size < MIN_DISTINCT_CHARACTERS) return false;
  return !COMMON_PASSWORDS.has(password.toLowerCase());
}
