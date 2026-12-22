export const PII_SCOPE_CLIENT_ACCESS_CODE = "sitter_clients.access_code";
export const PII_SCOPE_CLIENT_ACCESS_HINT = "sitter_clients.access_hint";
export const PII_SCOPE_CLIENT_PHONE = "sitter_clients.phone";
export const PII_SCOPE_CLIENT_UNIT = "sitter_clients.unit";
export const PII_SCOPE_VISIT_ACCESS_CODE = "sitter_visits.access_code";
export const PII_SCOPE_VISIT_ACCESS_HINT = "sitter_visits.access_hint";
export const PII_SCOPE_VISIT_ADDRESS = "sitter_visits.address";

export const DEFAULT_SERVICE_RATES = [
  {
    durationMinutes: 30,
    isCustom: false,
    name: "上门喂猫",
    rateFen: 6800,
    sortOrder: 0,
  },
  {
    durationMinutes: 45,
    isCustom: false,
    name: "上门遛狗",
    rateFen: 8800,
    sortOrder: 1,
  },
  {
    durationMinutes: 30,
    isCustom: false,
    name: "基础陪玩",
    rateFen: 7500,
    sortOrder: 2,
  },
  {
    durationMinutes: 60,
    isCustom: false,
    name: "长时遛狗",
    rateFen: 11800,
    sortOrder: 3,
  },
  {
    durationMinutes: 60,
    isCustom: false,
    name: "节日特护",
    rateFen: 15800,
    sortOrder: 4,
  },
] as const;

export const DEFAULT_CAT_CHECKLIST = [
  "喂粮换水",
  "铲猫砂",
  "拍视频反馈",
] as const;
export const DEFAULT_DOG_CHECKLIST = [
  "遛弯30分钟",
  "换水擦爪",
  "拍视频反馈",
] as const;

export const DEFAULT_CAT_RATE_FEN = 6800;
export const DEFAULT_CAT_SERVICE = "上门喂猫";
export const DEFAULT_DOG_RATE_FEN = 8800;
export const DEFAULT_DOG_SERVICE = "上门遛狗";
export const DEFAULT_VISIT_DURATION_MINUTES = 30;

export const INTAKE_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const MAX_ACCESS_CODE_CHARS = 80;
export const MAX_ACCESS_HINT_CHARS = 80;
export const MAX_BATCH_DATES = 60;
export const MAX_BATCH_SLOTS = 8;
export const MAX_BATCH_VISITS = 120;
export const MAX_CHECKLIST_ITEM_CHARS = 80;
export const MAX_CHECKLIST_ITEMS = 30;
export const MAX_CLIENTS_TAKE = 500;
export const MAX_COMPOUND_CHARS = 60;
export const MAX_DURATION_MINUTES = 480;
export const MAX_NOTE_CHARS = 500;
export const MAX_OFFLINE_INVOICE_ITEM_NAME_CHARS = 32;
export const MAX_OFFLINE_INVOICE_ITEM_QUANTITY = 99;
export const MAX_OFFLINE_INVOICE_ITEMS = 20;
export const MAX_OFFLINE_INVOICE_TOTAL_FEN = 20_000_000;
export const MAX_OFFLINE_INVOICES_TAKE = 500;
export const MAX_OWNER_CHARS = 40;
export const MAX_PET_BREED_CHARS = 32;
export const MAX_PET_NAME_CHARS = 24;
export const MAX_PETS_PER_CLIENT = 12;
export const MAX_PHONE_CHARS = 40;
export const MAX_RATE_FEN = 2_000_000;
export const MAX_REPORT_CHECK_ITEM_CHARS = 20;
export const MAX_REPORT_CHECK_ITEMS = 10;
export const MAX_REPORT_COMMUNITY_CHARS = 40;
export const MAX_REPORT_DURATION_MINUTES = 240;
export const MAX_REPORT_LOCATION_CHARS = 60;
export const MAX_REPORT_NOTE_CHARS = 300;
export const MAX_REPORT_OWNER_CHARS = 32;
export const MAX_REPORT_PET_CHARS = 24;
export const MAX_REPORT_PHOTOS = 4;
export const MAX_SERVICE_NAME_CHARS = 32;
export const MAX_SERVICES_PER_SITTER = 30;
export const MAX_TRIPS_TAKE = 500;
export const MAX_UNIT_CHARS = 60;
export const MAX_VET_CHARS = 80;
export const MAX_VISIT_PHOTOS = 9;
export const MAX_VISITS_TAKE = 2000;
export const MIN_DURATION_MINUTES = 5;
export const MIN_OFFLINE_INVOICE_ITEM_QUANTITY = 1;
export const MIN_RATE_FEN = 100;

export const SHARE_CODE_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";
export const SHARE_CODE_LENGTH = 12;

export const DOOR_PASSWORD_PATTERN =
  /(?:门锁|密码锁|开锁|门禁|入户|大门)\s*(?:密码)?\s*[:：是为]?\s*\d{4,12}/g;
export const MEDS_TAG_PATTERN = /药|胶囊|滴眼/;
export const START_TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
