/**
 * Câu báo cố định của "Nhập hóa đơn từ PDF". Tách khỏi `extract-invoice.ts` để server action import được mà
 * không nạp SDK Anthropic. Module thuần.
 */

export const AI_MESSAGES = {
  notConfigured: "Chưa cấu hình khóa AI — liên hệ quản trị",
  tooLong: "Tệp quá dài — tách tệp hoặc nhập tay",
  tooManyPages: "PDF quá 10 trang — nhập tay",
  refusal: "AI từ chối đọc tệp — nhập tay",
  maxTokens: "Tệp quá dài để đọc một lần — tách tệp hoặc nhập tay",
  badOutput: "AI trả kết quả không đúng mẫu — bấm Đọc lại",
  badKey: "Khóa AI không hợp lệ — liên hệ quản trị",
  badFile: "AI không mở được tệp (PDF hỏng hoặc có mật khẩu?)",
  timeout: "AI đọc quá lâu — tách tệp hoặc nhập tay",
  busy: "Dịch vụ AI bận hoặc mất kết nối — bấm Đọc lại",
} as const;
