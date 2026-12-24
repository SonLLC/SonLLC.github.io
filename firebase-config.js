const SECRET_NAME = "FIREBASE_CONFIG";

const REQUIRED_KEYS = [
  "apiKey",
  "authDomain",
  "databaseURL",
  "projectId",
  "storageBucket",
  "messagingSenderId",
  "appId",
];

function readRawConfig() {
  if (typeof process !== "undefined" && process.env) {
    const value = process.env[SECRET_NAME];
    if (value) return value;
  }

  if (typeof window !== "undefined" && window.__FIREBASE_CONFIG__) {
    return window.__FIREBASE_CONFIG__;
  }

  return null;
}

function parseConfig(raw) {
  if (!raw) return null;
  if (typeof raw === "object") return raw;

  try {
    return JSON.parse(raw);
  } catch (error) {
    console.error("[firebase-config] Invalid JSON configuration.", error);
    return null;
  }
}

function missingKeys(config) {
  return REQUIRED_KEYS.filter((key) => !config || !config[key]);
}

const parsed = parseConfig(readRawConfig());

if (!parsed) {
  throw new Error(
    `[firebase-config] Missing environment variable "${SECRET_NAME}".`
  );
}

const missing = missingKeys(parsed);

if (missing.length > 0) {
  throw new Error(
    `[firebase-config] Missing required keys: ${missing.join(", ")}`
  );
}

export const firebaseConfig = Object.freeze({ ...parsed });

export default firebaseConfig;
