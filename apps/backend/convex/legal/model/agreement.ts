import { v } from "convex/values";

import { sha256Hex } from "../../lib/crypto";
import { createAppError } from "../../lib/errors";

export type AgreementDefinition = {
  content: string;
  contentHash: string;
  requiredItems: AgreementItem[];
  title: string;
  version: string;
};

export type AgreementItem = {
  code: string;
  label: string;
};

export type AgreementRole = "OWNER" | "SITTER";

export const agreementItemValidator = v.object({
  code: v.string(),
  label: v.string(),
});

export const agreementDefinitionValidator = v.object({
  content: v.string(),
  contentHash: v.string(),
  requiredItems: v.array(agreementItemValidator),
  title: v.string(),
  version: v.string(),
});

export const AGREEMENT_ITEM_SERVICE = "service_agreement";
export const AGREEMENT_ROLE_OWNER: AgreementRole = "OWNER";
export const AGREEMENT_ROLE_SITTER: AgreementRole = "SITTER";
export const AGREEMENT_VERSION = "2026-11-15";
export const IDENTITY_CONSENT_VERSION = "2026-11-15";
export const SERVICE_AGREEMENT_TITLE = "上门宠物照护服务三方确认书";

export const IDENTITY_CONSENT_CONTENT =
  "实名核验授权说明：我授权平台及其依法选择的核验服务商，为账号安全、交易准入、反欺诈和争议处理目的，核验我提交的姓名与身份证件号码，并保存核验结果、时间及必要的安全日志。身份证件号码将加密存储，后台访问遵循最小权限并留存审计记录；除法律法规另有规定或为处理争议所必需外，不会向无关第三方提供。";

export const SERVICE_AGREEMENT_CONTENT = `《上门宠物照护服务三方确认书》

一、服务范围
平台提供宠物主与宠托师之间的信息匹配、订单留痕和争议协助，不提供动物诊疗、寄养或运输服务。宠物主与宠托师是服务的直接提供与接受方，平台不是宠物医疗或人身财产的保险人。

二、宠物主告知义务
宠物主应在下单前如实告知宠物疾病、传染病、攻击史、过敏、用药、饮食禁忌、逃逸风险、室内摄像头及可能影响服务安全的事项。因隐瞒或错误告知造成的损失，由宠物主依法承担相应责任。

三、宠托师履约义务
宠托师应按约定时间、清单和记录规范上门，不得擅自改变服务范围、转委托他人、带走宠物或财物，不得对宠物实施暴力。发现宠物异常、房屋安全风险或与描述不符时，应立即停止危险操作并联系宠物主和平台。

四、摄像头与影像
宠物主应披露室内摄像头和录音设备，影像仅限照护、安全和争议处理使用。宠托师应按订单要求拍摄必要的工作凭证，不得拍摄与履约无关的隐私，不得将影像用于宣传、传播或商业用途。

五、责任划分
宠物自身疾病突发、既往病史、主人未披露的风险，按宠物主过错和因果关系处理；宠托师违反操作规范、擅自处分财物或重大过失造成损失的，由宠托师承担相应责任；平台已履行审核、留痕、提示和争议协助义务的，在法律规定范围内不承担直接服务责任。

六、异常与事故处理
发生宠物受伤、走失、死亡、人身伤害或财物损失时，双方应立即救助、保护现场并通知平台。平台可依据订单记录、聊天记录、照片、签到记录和双方陈述组织协商；协商不成，任何一方可依法向有管辖权的机构主张权利。

七、个人信息
实名信息、身份证件号码、学籍材料和详细地址仅用于身份核验、履约安全和争议处理。平台采用加密存储、最小权限访问和操作留痕；未经授权不得向无关第三方披露，法律法规另有规定的除外。

八、生效与留档
双方在发布任务、提交报价或确认成交前勾选确认本确认书，即表示已阅读、理解并同意。平台保存协议版本、内容摘要、确认时间、网络地址和设备信息，作为订单履约与争议处理凭证。`;

export const OWNER_REQUIRED_ITEMS: readonly AgreementItem[] = [
  {
    code: "owner_health_truth",
    label: "我已如实告知宠物健康状况、攻击史、用药和过敏情况。",
  },
  {
    code: "owner_camera_disclosure",
    label: "我已披露室内摄像头及录音设备；服务期间不得用于与服务无关的用途。",
  },
  {
    code: "owner_media_consent",
    label: "我同意宠托师为履约和争议处理拍摄必要照片，并仅在订单范围内使用。",
  },
  {
    code: AGREEMENT_ITEM_SERVICE,
    label: "我已阅读并同意《上门宠物照护服务三方确认书》。",
  },
];

export const SITTER_REQUIRED_ITEMS: readonly AgreementItem[] = [
  {
    code: "sitter_identity_truth",
    label: "我确认实名信息真实，并同意平台为核验、风控和争议处理留档。",
  },
  {
    code: "sitter_visit_record",
    label: "我同意按订单要求签到、拍摄上门与完成凭证，并如实记录异常。",
  },
  {
    code: AGREEMENT_ITEM_SERVICE,
    label: "我已阅读并同意《上门宠物照护服务三方确认书》。",
  },
];

const agreementHashCache = new Map<AgreementRole, Promise<string>>();
let identityConsentHashPromise: null | Promise<string> = null;

const normalizeAgreementRole = (role: string): AgreementRole | null => {
  const normalized = role.trim().toUpperCase();

  if (normalized === AGREEMENT_ROLE_OWNER) {
    return AGREEMENT_ROLE_OWNER;
  }

  if (normalized === AGREEMENT_ROLE_SITTER) {
    return AGREEMENT_ROLE_SITTER;
  }

  return null;
};

const getRequiredItemsForRole = (
  role: string,
): null | readonly AgreementItem[] => {
  const normalized = normalizeAgreementRole(role);

  if (normalized === AGREEMENT_ROLE_OWNER) {
    return OWNER_REQUIRED_ITEMS;
  }

  if (normalized === AGREEMENT_ROLE_SITTER) {
    return SITTER_REQUIRED_ITEMS;
  }

  return null;
};

const getAgreementContentHash = async (
  role: AgreementRole,
  items: readonly AgreementItem[],
): Promise<string> => {
  const cached = agreementHashCache.get(role);

  if (cached !== undefined) {
    return await cached;
  }

  const sortedCodes = items.map((item) => item.code).toSorted();
  const payload = [
    AGREEMENT_VERSION,
    SERVICE_AGREEMENT_TITLE,
    SERVICE_AGREEMENT_CONTENT,
    ...sortedCodes,
  ].join("\n");
  const promise = sha256Hex(payload).catch((error: unknown) => {
    agreementHashCache.delete(role);
    throw error;
  });

  agreementHashCache.set(role, promise);

  return await promise;
};

export const getCurrentAgreement = async (
  role: string,
): Promise<AgreementDefinition | null> => {
  const normalizedRole = normalizeAgreementRole(role);

  if (normalizedRole === null) {
    return null;
  }

  const items =
    normalizedRole === AGREEMENT_ROLE_OWNER
      ? OWNER_REQUIRED_ITEMS
      : SITTER_REQUIRED_ITEMS;
  const contentHash = await getAgreementContentHash(normalizedRole, items);

  return {
    content: SERVICE_AGREEMENT_CONTENT,
    contentHash,
    requiredItems: items.map((item) => ({ ...item })),
    title: SERVICE_AGREEMENT_TITLE,
    version: AGREEMENT_VERSION,
  };
};

export const getIdentityConsentHash = async (): Promise<string> => {
  if (identityConsentHashPromise === null) {
    identityConsentHashPromise = sha256Hex(
      `${IDENTITY_CONSENT_VERSION}\n${IDENTITY_CONSENT_CONTENT}`,
    ).catch((error: unknown) => {
      identityConsentHashPromise = null;
      throw error;
    });
  }

  return await identityConsentHashPromise;
};

export const validateAgreementAcceptance = (
  role: string,
  version: string,
  accepted: readonly string[],
): void => {
  const items = getRequiredItemsForRole(role);

  if (items === null) {
    throw createAppError("VALIDATION_ERROR", "协议角色无效");
  }

  if (version.trim() !== AGREEMENT_VERSION) {
    throw createAppError("VALIDATION_ERROR", "协议版本已更新，请重新确认");
  }

  const present = new Set(accepted.map((item) => item.trim()));

  for (const item of items) {
    if (!present.has(item.code)) {
      throw createAppError("VALIDATION_ERROR", "请先完整勾选必选协议条款");
    }
  }
};

export const normalizeAgreementItems = (
  role: string,
  accepted: readonly string[],
): string[] => {
  const items = getRequiredItemsForRole(role);

  if (items === null) {
    return [];
  }

  const present = new Set(accepted.map((item) => item.trim()));
  const matched: string[] = [];

  for (const item of items) {
    if (present.has(item.code)) {
      matched.push(item.code);
    }
  }

  return matched.toSorted();
};
