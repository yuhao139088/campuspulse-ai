export const localeStorageKey = "campuspulse.locale";

export function appearanceKey(setting: "theme" | "motion", userId: string) {
  return "campuspulse-" + setting + "-" + encodeURIComponent(userId);
}

// Mirror explicit choices before the next navigation, even before Save preferences.
export function rememberPreference(key: string, value: string) {
  try {
    const secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = key + "=" + encodeURIComponent(value) + "; Path=/; Max-Age=31536000; SameSite=Lax" + secure;
  } catch { /* Browser storage can still be used when cookies are blocked. */ }
}
