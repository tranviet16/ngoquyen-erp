import { describe, expect, it } from "vitest";
import { ADMIN_NOT_OWNER, ADMIN_SETUP_HINT, UPLOADER_AI_OFF, UPLOADER_NO_OWNER, uploaderAiNotice } from "../uploader-ai-notice";

const OFF = "AI đọc tệp đang tắt — vẫn tải lên và nhập tay được";

describe("uploaderAiNotice", () => {
  it("tells staff the AI is off when the box cannot be read", () => {
    expect(uploaderAiNotice({ readReason: OFF, ownerConfigured: true, isAdmin: false })).toBe(UPLOADER_AI_OFF);
    expect(uploaderAiNotice({ readReason: OFF, ownerConfigured: false, isAdmin: false })).toBe(UPLOADER_AI_OFF);
  });

  it("tells staff no one can read when the AI is on but no owner is set", () => {
    expect(uploaderAiNotice({ readReason: null, ownerConfigured: false, isAdmin: false })).toBe(UPLOADER_NO_OWNER);
  });

  it("shows nothing to staff once the AI is on and an owner is set", () => {
    expect(uploaderAiNotice({ readReason: null, ownerConfigured: true, isAdmin: false })).toBeNull();
  });

  it("tells an admin who is not the owner why they see only their files, with the setup pointer while AI cannot read", () => {
    expect(uploaderAiNotice({ readReason: OFF, ownerConfigured: false, isAdmin: true }))
      .toBe(`${UPLOADER_AI_OFF} ${ADMIN_NOT_OWNER} ${ADMIN_SETUP_HINT}`);
    expect(uploaderAiNotice({ readReason: null, ownerConfigured: false, isAdmin: true }))
      .toBe(`${UPLOADER_NO_OWNER} ${ADMIN_NOT_OWNER} ${ADMIN_SETUP_HINT}`);
  });

  it("drops the setup pointer for an admin once the AI is fully on", () => {
    expect(uploaderAiNotice({ readReason: null, ownerConfigured: true, isAdmin: true })).toBe(ADMIN_NOT_OWNER);
  });
});
