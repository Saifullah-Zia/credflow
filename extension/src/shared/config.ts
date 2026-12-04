/** Build-time settings (see .env.development / .env.production). The production build refuses non-https addresses. */
export const BUILD_MODE = import.meta.env.MODE as "development" | "test" | "production" | "office";
export const DEFAULT_API_URL = String(import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");
export const APP_URL = String(import.meta.env.VITE_APP_URL || DEFAULT_API_URL).replace(/\/+$/, "");
/** Only development builds may point at a different backend (Settings tab). Production is locked to its build address. */
export const API_URL_EDITABLE = BUILD_MODE !== "production";
