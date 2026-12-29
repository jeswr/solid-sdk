// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
import { expect, test, vi } from "vitest";
import * as api from "./index.js";

vi.mock("@capacitor/core", () => {
  throw new Error("The root entry must not import Capacitor");
});

test("the root entry point exposes the runtime API without importing Capacitor", () => {
  expect(Object.keys(api).sort()).toEqual([
    "AuthorizationError",
    "AuthorizationRequestError",
    "BusyError",
    "DEFAULT_SHARE_LIMITS",
    "DEFAULT_SHARE_STAGING_LIMITS",
    "InvalidShareError",
    "MOBILE_CLIENT_ID_PATH",
    "MOBILE_REDIRECT_URI",
    "NativeAuthError",
    "PDF_PREVIEW_CHUNK_BYTES",
    "PDF_PREVIEW_MAX_BYTES",
    "PDF_PREVIEW_NAME_CODE_POINTS",
    "PdfPreviewError",
    "SecureStoreError",
    "ShareUnavailableError",
    "StateMismatchError",
    "SuiteNativeError",
    "USER_CANCELLED",
    "UserCancelledError",
    "clearPdfPreviews",
    "createNativeCodeDriver",
    "createRefreshTokenStore",
    "createSecureStore",
    "createShareInbox",
    "isNativeApp",
    "isUnlockRefused",
    "mobileClientIdDocument",
    "nativeClientIdDocument",
    "openPdf",
    "parseRedirect",
    "platform",
    "refreshTokenGrantKey",
    "refreshTokenKey",
    "sanitiseFileName",
    "secureStoreFailure",
    "share",
    "shareFiles",
    "stageFile",
    "unlockRefusal",
    "validatePredecessorOrigins",
    "validateShareBatch",
  ]);
  expect(new api.UserCancelledError("x")).toBeInstanceOf(api.SuiteNativeError);
  expect(new api.SuiteNativeError("x").name).toBe("SuiteNativeError");
});
