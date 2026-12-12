import type { Infer } from "convex/values";

import { v } from "convex/values";

import type { MutationCtx, QueryCtx } from "../_generated/server";

import { recordAuditLog } from "../lib/audit";
import { createAppError } from "../lib/errors";
import { sha256Hex } from "../lib/session";
import { charLength, normalizeTrimmed } from "../lib/text";
import { legalDocumentKeyValidator } from "../lib/validators";

export type UserAgreementInput = {
  content: string;
  effectiveDate: string;
  operatorName: string;
  serviceContact: string;
  summary: string;
  title: string;
  version: string;
};

export type UserAgreementView = Infer<typeof userAgreementViewValidator>;

const EFFECTIVE_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_CONTACT_CHARS = 200;
const MAX_CONTENT_CHARS = 50_000;
const MAX_OPERATOR_CHARS = 100;
const MAX_SUMMARY_CHARS = 1000;
const MAX_TITLE_CHARS = 80;
const MAX_VERSION_CHARS = 40;
const MIN_CONTACT_CHARS = 2;
const MIN_CONTENT_CHARS = 100;
const MIN_OPERATOR_CHARS = 2;
const MIN_SUMMARY_CHARS = 10;
const MIN_TITLE_CHARS = 2;
const MIN_VERSION_CHARS = 1;

export const USER_AGREEMENT_DOC_KEY = "USER_AGREEMENT" as const;

export const userAgreementViewValidator = v.object({
  content: v.string(),
  contentHash: v.string(),
  docKey: legalDocumentKeyValidator,
  effectiveDate: v.string(),
  isCustomized: v.boolean(),
  operatorName: v.string(),
  serviceContact: v.string(),
  summary: v.string(),
  title: v.string(),
  updatedAt: v.union(v.number(), v.null()),
  updatedBy: v.string(),
  version: v.string(),
});

export const DEFAULT_USER_AGREEMENT: UserAgreementInput = {
  content: `欢迎使用「邻宠到家」（亦称“喂宠到家”，含微信小程序、官方网站 www.homepet.app 及关联服务，以下统称“本平台”）。请您在注册、登录、发布或承接上门宠物照护任务、参与社区互动及使用本平台任何功能前，仔细阅读并充分理解本《用户服务协议》（以下简称“本协议”）的全部内容。

一、定义与适用范围
1.1 本平台：指由运营主体依法运营、为宠物主人（以下简称“宠主”）与实名宠护师（亦称“宠托师”，以下简称“宠护师”）提供社区上门宠物照护信息撮合、履约留痕、资金托管结算、争议协助及宠物社区交流的技术服务平台。
1.2 宠主：指年满 18 周岁、具有完全民事行为能力，在本平台发布上门宠物照护需求、支付费用并接受照护服务的注册用户。
1.3 宠护师：指年满 18 周岁、具有完全民事行为能力，完成本平台实名核验（并可自愿点亮高校学籍徽章），通过本平台响应需求并提供非医疗类上门宠物照护服务的独立自然人服务提供方。
1.4 关联规则：本平台公示的《上门宠物照护服务三方确认书》《实名核验授权说明》《隐私政策》及微信小程序页面明示的费率、取消、退款、结算和社区规范均为本协议的有效组成部分，与本协议具有同等法律效力。

二、平台法律角色与服务边界
2.1 技术中介定位：本平台仅作为互联网信息与交易技术服务提供方，不直接提供上门宠物照护服务。宠主与宠护师是每一笔照护服务的直接相对方，双方基于平台订单及《上门宠物照护服务三方确认书》建立直接的服务合同关系。
2.2 独立服务关系：宠护师系独立提供劳务/服务的自然人，自主决定是否报价、接单及安排服务时间，与本平台之间不构成任何劳动关系、劳务派遣关系、雇佣关系、合伙关系或代理关系。
2.3 非医疗与非寄养边界：本平台支持的服务严格限定为非医疗类日常照护（包括上门喂食、换水、清理猫砂/排泄物、环境巡检、陪伴互动、拍照反馈，以及在平台明确开放品类与犬只体重限制内的合规上门遛宠）。本平台不是动物诊疗机构，不含动物医疗诊治、处方喂药、注射、手术、集中寄养、活体运输、洗护美容或烈性犬/禁养犬牵引等超出约定范围的行为。
2.4 非保险人声明：本平台不是保险公司，不提供商业保险承保服务，任何交易保障或争议协助机制均不替代商业宠物医疗险、家财险或第三者责任险。我们鼓励宠主与宠护师根据自身需求自行投保相应商业保险。
2.5 核验局限性说明：本平台为交易安全提供 18+ 实名核验（如人脸核身或人工核验）及选填的学信网高校学籍在线核验，但相关核验仅反映核验提交当下的证件或学籍真实状态，无法涵盖未联网记录、事后状态变更或个人主观履约表现。宠主应结合认证标记、历史完单数、评价记录与沟通情况自主择优选择宠护师，系统不会强制为宠主自动指派最低价人选。

三、账号注册、实名核验与账号治理
3.1 注册资格：您须年满 18 周岁且具备完全民事行为能力方可使用本平台交易功能。如您未满 18 周岁或系限制/无民事行为能力人，请勿注册或使用交易服务；如因隐瞒年龄或冒用他人身份造成损失，相关责任由您及您的法定监护人依法承担。
3.2 实名与学籍核验：为保障入户安全，交易双方须在发布任务或提交报价前完成 18+ 实名核验。宠护师可自愿提交学信网《教育部学籍在线验证报告》在线验证码以点亮“高校学籍徽章”，徽章在核验有效期内展示，过期后需重新核验。
3.3 账号安全与禁止借用：本平台账号仅限本人使用，严禁以任何方式出借、出租、转让、冒用账号或由他人代为接单上门。因账号保管不善或转借他人引发的一切法律责任与安全后果，由账号实名主体自行承担。
3.4 账号限制与注销：若用户存在虚假核验、私下跳单、虐待宠物、骚扰他人、盗窃财物、恶意刷单或严重违规行为，平台有权视情节采取警告、屏蔽展示、取消早鸟/复购权益、限制接单、冻结结算乃至永久停用账号等措施。用户可在结清所有进行中订单、退款、争议及可提现余额后申请注销账号。

四、任务发布、报价成交与严禁私下交易
4.1 预约与模式：宠主可通过反向竞价（设定预算上限，由附近 5km 至 10km 范围内的实名宠护师自主报价，报价截止前宠护师最多可修改 2 次报价）、一口价或熟人定向预约等方式发布任务。单次任务预约时间须符合平台明示的提前预约窗口（默认提前 6 小时至 14 天内）、宠物数量上限（默认单次最多 3 只宠物）及连续服务天数上限（默认最多 7 天）。
4.2 三方确认留痕：宠主发布任务前、宠护师提交报价前均须逐项勾选确认当次订单适用的《上门宠物照护服务三方确认书》。平台将完整留存协议版本、内容摘要（哈希值）、确认时间、确认角色及必要的网络设备日志，作为履约与争议处理凭证。
4.3 支付与超时处理：宠主选定宠护师后，须在页面明示的支付时限内通过微信支付完成付款，订单方正式生效并锁定宠护师档期。若订单超时关闭后仍因支付通道延迟发生扣款（超时支付），系统将自动进入原路退款审核并全额退回。
4.4 严禁私下交易（禁止跳单）：宠主与宠护师经由本平台建立联系后，不得以规避平台服务费等任何目的，诱导或转至微信转账、现金或其他第三方渠道进行私下预约与付款。任何脱离本平台的私下交易均不受平台门牌风控、GPS 打卡留痕、资金托管结算及客服争议调解等保障，且平台有权对违规诱导或参与跳单的账号采取限制接单、取消优惠配额或停用账号处理。

五、双边服务费、资金托管与提现规则
5.1 透明计费：本平台实行公开透明的双边平台技术服务费机制。宠主实付金额 = 基础服务费 + 宠主平台服务费（按服务品类执行页面明示的费率及保底/封顶上限）；宠护师实得金额 = 基础服务费 - 宠护师平台佣金。新认证宠护师可享受平台公示的早鸟免佣配额（默认前 10 单 0 佣金）；同一宠主与宠护师建立熟人复购关系后，系统按完成单数阶梯自动降低双边费率。具体金额以下单与报价页面实时试算及订单价格快照为准。
5.2 托管与自动验收：宠主支付的款项由合规支付通道及平台账务系统进行托管记账。宠护师按约完工并提交影像凭证后，订单进入“待验收”状态；宠主可主动点击确认验收，若宠主在完工提交后 24 小时内未提出异议且未发起争议，系统将自动确认验收完成。
5.3 冷静期解冻与提现：订单验收完成后，经平台公示的售后冷静期（默认 24 小时，即 T+1）且无进行中争议，对应收益自动转为宠护师可提现余额。余额达到提现门槛（默认满 ¥50、免手续费、每周限提现 2 次，以小程序“收益与提现”页实时规则为准）后，宠护师可申请提现至本人绑定的微信零钱账户，审核通过后预计 T+1 工作日到账。宠护师通过本平台取得的服务报酬应依法自行申报缴纳相关税费。

六、宠主权利与义务（健康告知、居家安全与摄像头披露）
6.1 宠物信息如实告知：宠主须在下单前如实披露宠物种类、品种、年龄、体重、疫苗及驱虫情况、既往病史、慢性病、传染病、过敏史、饮食禁忌、应激反应、攻击/咬伤史及开窗逃逸风险，并备齐充足且在保质期内的粮水、猫砂与基础清洁用品。禁止隐瞒传染病患宠、未接种法定狂犬疫苗的犬只或严重攻击史。因宠主隐瞒或错误告知造成宠物伤亡、宠护师人身伤害或第三方损失的，由宠主依法承担相应责任。
6.2 居家安全与门禁管理：宠主须在离家前排查水电、燃气、门窗及高楼阳台防护隐患，妥善保管现金、珠宝、贵重物品、证照及隐私资料。强烈建议为宠护师设置智能门锁一次性/限时密码或使用密码钥匙盒，并在服务结束后立即删除临时密码或回收钥匙。未经事先明确告知并取得宠护师同意，宠主不得在约定上门时段内留置陌生或无关人员在室内，以免引发安全误解或风险。
6.3 室内摄像头与录音设备披露：宠主须在下单前如实披露服务空间内的监控摄像头及录音设备。严禁在洗手间、更衣区等涉及个人隐私的空间设置隐蔽拍摄或窃听设备。监控影像仅限用于核验宠物照护状态、保障家庭安全及处理订单争议，宠主不得将含宠护师肖像或隐私的监控画面进行恶意剪辑、网络曝光或用于任何商业传播。
6.4 紧急联系人与医疗预案：建议宠主在任务备注中预留本地紧急联系人电话及常用宠物医院信息，以便发生突发状况时第一时间响应。

七、宠护师权利与义务（履约留痕、动物福利与保密红线）
7.1 本人按约履约与全流程留痕：宠护师须由本人按约定日期与时间窗准时上门，规范完成 GPS 定位签到（默认距离服务地址 500 米范围内）、到场拍照、照护清单逐项勾选、达到约定最低停留时长（默认单次上门喂养不少于 20 分钟）、离场确认及上传真实有效的服务凭证照片（默认 2 至 9 张）。严禁虚假打卡、提前离场、转委托他人代为上门或私自带亲友、外来宠物进入宠主家中。
7.2 动物福利与安全红线：宠护师应以耐心、温和、科学的方式照护宠物，严禁任何形式的虐待、殴打、体罚、恐吓、疏忽遗弃或违规喂食非宠主提供的食品与药物。提供上门遛宠服务时，须全程规范佩戴牵引绳、及时清理排泄物、避开高危犬只及车流密集路段，严禁放绳撒手。
7.3 入户隐私与财物保密义务：成交付款后系统短期开放的宠主详细门牌号、门锁密码、联系方式及室内信息仅限本次订单履约使用。宠护师严禁抄录留存门牌与密码、私配钥匙、翻动与照护无关的抽屉/卧室/财物或擅自拿走任何物品，亦不得在服务结束后私自再次上门或骚扰宠主。
7.4 影像拍摄边界：宠护师拍摄的照片与视频应仅聚焦于宠物状态、食盆水碗、猫砂盆及必要门锁闭合状态，严禁拍摄宠主私密空间、证件账单或其他无关隐私；未经宠主明确书面许可，严禁将订单影像发布至任何公开社交平台或用于个人商业宣传。

八、取消、退款与爽约处理规则
8.1 付款前自由取消：任务处于“竞价中”或“待支付”状态时，宠主可随时直接撤单或重新发起竞价，无需承担任何违约费用。
8.2 已付款、服务开始前退款：订单处于“已预约（PAID/BOOKED）”状态且宠护师尚未到场签到前，宠主可在订单详情页提交退款申请并填写原因；经平台人工核查通过后，退款将按规则通过微信支付原路退回至宠主付款账户。若因临近服务开始时间临时取消导致宠护师已出发或产生明显档期损失，平台有权结合双方沟通记录与实际履约准备情况协调合理处置方案。
8.3 服务开始后不支持直接取消：一旦宠护师完成到场签到进入“服务中（IN_SERVICE）”状态，系统不再支持宠主直接一键取消订单；如对服务质量、停留时长或宠物安全存在异议，请立即通过订单页“发起争议”由平台冻结结算并介入核查。
8.4 宠护师爽约与单方取消：宠护师确认接单并锁定档期后，如非不可抗力不得无故爽约、迟到或单方取消。确因突发紧急情况无法履约的，须第一时间通知宠主与平台客服以协助重新安排。无故爽约的，全额退还宠主对应未履约费用，平台有权视情节对宠护师采取警告、降低排序、取消早鸟资格、限制接单乃至永久封禁账号等处罚。

九、突发应急、紧急就医授权与逾期失联处置
9.1 突发异常应急流程：服务期间如遇门锁故障无法开门、房屋漏水/断电/燃气异常、宠物突发急病、外伤、剧烈应激攻击或意外走失等情况，宠护师应第一时间停止高风险操作，优先保障人身与宠物安全，立即联系宠主并通过小程序订单页一键上报异常，配合平台客服应急处置并保护现场与留存证据。
9.2 紧急医疗救助授权：如宠物在服务期间突发危及生命或健康恶化的紧急状况，且宠护师与平台在合理时间内通过电话及消息均无法联系到宠主及其紧急联系人，宠主在此授权宠护师在平台协助下将宠物送往宠主指定或就近具备资质的正规宠物医院实施必要急救。因宠物自身潜在疾病、既往病史、自然衰老、意外突发或宠主未如实告知所产生的医疗、检查、交通及抢救费用由宠主承担；如经核查系宠护师违反操作规范、故意或重大过失所致，由宠护师依法承担相应赔偿责任。
9.3 宠主逾期失联处置：若全部约定服务期满后，宠主因不可预期原因长期失联且未续订服务，导致宠物面临断粮断水等福利风险，宠主同意平台及宠护师有权联系其紧急联系人，并在持续无法取得联系时出于动物福利需要协助转交正规宠物寄养机构或安排临时照护，由此产生的合理托管、医疗与照护费用由宠主承担。

十、订单争议冻结与平台调解机制
10.1 争议发起：订单处于服务中、待验收及售后冷静期内，如发生照护未完成、停留时长不足、宠物安全异常、门锁/财物异常或未按时上门等纠纷，任一方均可随时在小程序订单页发起争议并上传照片、聊天记录等客观证据。
10.2 资金冻结与客服介入：争议一经提交，系统自动将对应结算记录置为“冻结中（ON_HOLD）”并暂停自动放款。平台人工客服（常规在线时间见页面公示）将基于订单价格快照、《上门宠物照护服务三方确认书》留痕、GPS 签到离场坐标与距离、照护清单、服务照片、订单内聊天记录及双方陈述开展核查。
10.3 调解裁决与司法救济：平台依据事实证据与公示规则作出平台层面的交易处置（包括裁决退款、部分协商退款或裁决放款）。本平台并非司法或仲裁机关，交易双方如对平台调解结果仍有异议，不影响任一方依法向人民调解委员会、消费者协会、仲裁机构或有管辖权的人民法院主张权利，平台将依法配合提供订单留痕记录。

十一、评价规则、社区「毛孩子时光册」与 AI 照护贴士
11.1 真实客观评价：订单完成后双方可进行互评，评价内容应客观真实，严禁虚假刷单、恶意差评、人身攻击、威胁勒索或在评价中披露对方真实姓名、电话、门牌号等个人隐私。
11.2 社区内容规范：用户在使用「毛孩子时光册」发布宠物动态、图文及生成分享纪念卡时，须严格遵守《网络安全法》《网络信息内容生态治理规定》等法律法规，严禁发布违法违规、政治敏感、淫秽色情、暴力血腥、虐待动物、诈骗广告、引流跳单或侵犯他人肖像权/著作权的内容。本平台接入微信内容安全校验及 AI/人工审核机制，有权对涉嫌违规内容采取拦截、隐藏、驳回、删除及账号处罚措施。
11.3 用户内容授权：用户对其在本平台发布的原创文字、图片保留完整著作权；为向您提供社区展示、生成分享纪念卡、图片压缩缓存及内容安全审核等服务，您授予本平台免费的、非独占的、可在平台服务范围内展示与技术处理的许可。您设为“仅自己可见”的私密记录不会被平台对外公开展示。
11.4 AI 每日照护贴士免责：本平台首页结合天气与宠物种类生成的“每日照护贴士”属于基于通用养宠知识的自动化提示，仅供日常参考，不构成专业兽医诊断、用药指导或治疗方案；如宠物出现身体异常，请及时前往正规宠物医院就诊。

十二、个人信息保护与数据安全
12.1 保护原则：本平台高度重视用户个人信息与隐私安全，严格遵循《个人信息保护法》及合法、正当、必要、诚信原则收集和处理信息。关于信息收集范围、使用目的、存储期限及您的查阅、更正、删除和撤回授权权利，以平台《隐私政策》及微信小程序隐私保护指引为准。
12.2 敏感信息加密与最小权限：本平台对实名证件号码、真实姓名、详细门牌地址及学籍核验信息实施加密存储与前端脱敏展示；详细门牌地址严格实行“成交前隐藏、履约期限时开放、订单取消/退款后自动隐藏”策略；后台人员访问敏感信息遵循最小权限原则并全程记录操作审计日志，未经授权或法律强制要求绝不向无关第三方披露。

十三、知识产权
13.1 本平台所使用的商标、品牌标识（包括“邻宠到家”“喂宠到家”）、界面视觉设计、软件代码、文档规范、图标素材及平台编排数据等知识产权均归本平台运营主体或相关权利人所有。未经书面许可，任何单位或个人不得擅自复制、抓取、反编译、修改、传播或用于商业用途。

十四、责任边界、违约责任与不可抗力
14.1 过错分责原则：本平台已履行主体核验辅助、规则显著提示、门牌脱敏加密、履约留痕和争议冻结协助义务的，对因宠主隐瞒宠物/居家风险、宠物自身疾病突发或衰老、宠护师违反操作规范或第三方侵权行为导致的损害，依法由直接过错方按因果关系承担相应责任。但本协议中任何条款均不免除法律法规明确规定不得免除的责任（包括造成对方人身损害，或者因故意、重大过失造成对方财产损失的法定责任）。
14.2 违约救济：任何一方违反本协议约定给对方或本平台造成损失的，应依法承担赔偿责任。因用户违法违规行为导致本平台遭受行政处罚或第三方索赔的，违约用户应赔偿本平台因此产生的实际直接损失及合理维权费用。
14.3 不可抗力与技术风险：因地震、台风、暴雨、洪水、战争、公共卫生事件、政府管制指令、电力或基础电信故障、微信平台或第三方支付通道系统中断等不可抗力或非平台可控因素导致服务延迟、中止或无法履行的，受影响方应在合理时间内通知对方并采取减损措施，在不可抗力影响范围内依法免除违约责任。

十五、协议变更、通知送达、法律适用与争议解决
15.1 协议修订与公示：本平台可根据国家法律法规变化及业务发展需要适时修订本协议，并在微信小程序显著位置提前公示更新内容、版本号与生效日期（涉及核心交易规则或用户重大权益变更的，将提前不少于 7 日公示）。如您不同意修订后的内容，有权停止使用本平台并妥善处理已有未完结订单；您在更新版本生效后继续使用本平台服务，即视为您已充分阅读并接受修订后的协议。
15.2 通知送达：本平台通过小程序站内公告、订单消息、订阅消息、页面弹窗或您预留的联系方式发出的通知，自发出之日起视为有效送达。
15.3 法律适用与管辖：本协议的订立、生效、履行、解释及争议解决均适用中华人民共和国大陆地区法律（不含冲突法规则）。因本协议或使用本平台服务产生的任何争议，双方应首先通过友好协商解决；协商不成的，任何一方均有权向本平台运营主体所在地有管辖权的人民法院提起诉讼。
15.4 条款独立性：本协议任一条款如被认定部分无效或不可执行，不影响其余条款的持续有效与可执行性。`,
  effectiveDate: "2026-12-12",
  operatorName: "邻宠到家 / 喂宠到家平台运营团队",
  serviceContact:
    "客服在线时间 09:00–21:00（小程序“我的-联系客服”或订单内一键上报异常）",
  summary:
    "【重要提示】在您使用邻宠到家（喂宠到家）前，请重点关注：（1）平台为社区上门宠物照护信息撮合与履约保障技术平台，宠护师系 18+ 实名独立服务提供方，平台非雇主、非宠物诊疗机构、亦非商业保险人；（2）仅限非医疗类日常照护，不含诊疗、处方喂药、寄养与烈性犬牵引；（3）严禁私下跳单交易，平台对成交前隐藏门牌、服务留痕、24 小时自动验收、T+1 冷静期结算及争议冻结提供保障；（4）宠主须如实披露宠物健康/攻击史及室内摄像头，并授权危及生命且失联时的紧急就医协助；（5）本协议适用中华人民共和国大陆地区法律，重大变更将提前不少于 7 日公示。",
  title: "邻宠到家用户服务协议",
  version: "2026-12-12",
};

const normalizeContentText = (raw: string): string => {
  return raw.replaceAll("\r\n", "\n").replaceAll("\r", "\n").trim();
};

const isValidEffectiveDate = (value: string): boolean => {
  const match = EFFECTIVE_DATE_PATTERN.exec(value);

  if (!match) {
    return false;
  }

  const year = Number.parseInt(match[1] ?? "", 10);
  const month = Number.parseInt(match[2] ?? "", 10);
  const day = Number.parseInt(match[3] ?? "", 10);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const parsed = new Date(Date.UTC(year, month - 1, day));

  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
};

export const validateUserAgreementInput = (
  input: UserAgreementInput,
): UserAgreementInput => {
  const title = normalizeTrimmed(input.title);
  const version = normalizeTrimmed(input.version);
  const effectiveDate = normalizeTrimmed(input.effectiveDate);
  const operatorName = normalizeTrimmed(input.operatorName);
  const serviceContact = normalizeTrimmed(input.serviceContact);
  const summary = normalizeContentText(input.summary);
  const content = normalizeContentText(input.content);

  if (
    charLength(title) < MIN_TITLE_CHARS ||
    charLength(title) > MAX_TITLE_CHARS
  ) {
    throw createAppError("VALIDATION_ERROR", "协议标题需在 2–80 字之间");
  }

  if (
    charLength(version) < MIN_VERSION_CHARS ||
    charLength(version) > MAX_VERSION_CHARS
  ) {
    throw createAppError("VALIDATION_ERROR", "协议版本号需在 1–40 字之间");
  }

  if (!isValidEffectiveDate(effectiveDate)) {
    throw createAppError(
      "VALIDATION_ERROR",
      "生效日期格式不正确，请使用 YYYY-MM-DD 格式",
    );
  }

  if (
    charLength(operatorName) < MIN_OPERATOR_CHARS ||
    charLength(operatorName) > MAX_OPERATOR_CHARS
  ) {
    throw createAppError("VALIDATION_ERROR", "运营主体名称需在 2–100 字之间");
  }

  if (
    charLength(serviceContact) < MIN_CONTACT_CHARS ||
    charLength(serviceContact) > MAX_CONTACT_CHARS
  ) {
    throw createAppError("VALIDATION_ERROR", "客服联系方式需在 2–200 字之间");
  }

  if (
    charLength(summary) < MIN_SUMMARY_CHARS ||
    charLength(summary) > MAX_SUMMARY_CHARS
  ) {
    throw createAppError("VALIDATION_ERROR", "重点提示摘要需在 10–1000 字之间");
  }

  if (
    charLength(content) < MIN_CONTENT_CHARS ||
    charLength(content) > MAX_CONTENT_CHARS
  ) {
    throw createAppError("VALIDATION_ERROR", "协议正文需在 100–50000 字之间");
  }

  return {
    content,
    effectiveDate,
    operatorName,
    serviceContact,
    summary,
    title,
    version,
  };
};

export const computeUserAgreementHash = async (
  input: UserAgreementInput,
): Promise<string> => {
  const payload = [
    USER_AGREEMENT_DOC_KEY,
    input.version,
    input.effectiveDate,
    input.title,
    input.operatorName,
    input.serviceContact,
    input.summary,
    input.content,
  ].join("\n");

  return await sha256Hex(payload);
};

const buildDefaultUserAgreementView = async (): Promise<UserAgreementView> => {
  const contentHash = await computeUserAgreementHash(DEFAULT_USER_AGREEMENT);

  return {
    content: DEFAULT_USER_AGREEMENT.content,
    contentHash,
    docKey: USER_AGREEMENT_DOC_KEY,
    effectiveDate: DEFAULT_USER_AGREEMENT.effectiveDate,
    isCustomized: false,
    operatorName: DEFAULT_USER_AGREEMENT.operatorName,
    serviceContact: DEFAULT_USER_AGREEMENT.serviceContact,
    summary: DEFAULT_USER_AGREEMENT.summary,
    title: DEFAULT_USER_AGREEMENT.title,
    updatedAt: null,
    updatedBy: "",
    version: DEFAULT_USER_AGREEMENT.version,
  };
};

export const getUserAgreementData = async (
  ctx: MutationCtx | QueryCtx,
): Promise<UserAgreementView> => {
  const doc = await ctx.db
    .query("legalDocuments")
    .withIndex("by_doc_key", (q) => q.eq("docKey", USER_AGREEMENT_DOC_KEY))
    .unique();

  if (doc === null) {
    return await buildDefaultUserAgreementView();
  }

  return {
    content: doc.content,
    contentHash: doc.contentHash,
    docKey: doc.docKey,
    effectiveDate: doc.effectiveDate,
    isCustomized: true,
    operatorName: doc.operatorName,
    serviceContact: doc.serviceContact,
    summary: doc.summary,
    title: doc.title,
    updatedAt: doc.updatedAt,
    updatedBy: doc.updatedBy,
    version: doc.version,
  };
};

export const saveUserAgreementTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    input: UserAgreementInput;
    now: number;
  },
): Promise<UserAgreementView> => {
  const validated = validateUserAgreementInput(params.input);
  const contentHash = await computeUserAgreementHash(validated);
  const existing = await ctx.db
    .query("legalDocuments")
    .withIndex("by_doc_key", (q) => q.eq("docKey", USER_AGREEMENT_DOC_KEY))
    .unique();

  if (existing !== null) {
    const unchanged =
      existing.contentHash === contentHash &&
      existing.title === validated.title &&
      existing.version === validated.version &&
      existing.effectiveDate === validated.effectiveDate &&
      existing.operatorName === validated.operatorName &&
      existing.serviceContact === validated.serviceContact &&
      existing.summary === validated.summary &&
      existing.content === validated.content;

    if (unchanged) {
      return {
        content: existing.content,
        contentHash: existing.contentHash,
        docKey: existing.docKey,
        effectiveDate: existing.effectiveDate,
        isCustomized: true,
        operatorName: existing.operatorName,
        serviceContact: existing.serviceContact,
        summary: existing.summary,
        title: existing.title,
        updatedAt: existing.updatedAt,
        updatedBy: existing.updatedBy,
        version: existing.version,
      };
    }

    await ctx.db.patch("legalDocuments", existing._id, {
      content: validated.content,
      contentHash,
      effectiveDate: validated.effectiveDate,
      operatorName: validated.operatorName,
      serviceContact: validated.serviceContact,
      summary: validated.summary,
      title: validated.title,
      updatedAt: params.now,
      updatedBy: params.actor,
      version: validated.version,
    });

    await recordAuditLog(ctx, {
      action: "LEGAL_DOCUMENT_UPDATED",
      actor: params.actor,
      detail: `更新用户协议（版本 ${validated.version}，生效日期 ${validated.effectiveDate}）`,
      resourceId: existing._id,
      resourceType: "legalDocument",
    });

    return {
      content: validated.content,
      contentHash,
      docKey: USER_AGREEMENT_DOC_KEY,
      effectiveDate: validated.effectiveDate,
      isCustomized: true,
      operatorName: validated.operatorName,
      serviceContact: validated.serviceContact,
      summary: validated.summary,
      title: validated.title,
      updatedAt: params.now,
      updatedBy: params.actor,
      version: validated.version,
    };
  }

  const insertedId = await ctx.db.insert("legalDocuments", {
    content: validated.content,
    contentHash,
    docKey: USER_AGREEMENT_DOC_KEY,
    effectiveDate: validated.effectiveDate,
    operatorName: validated.operatorName,
    serviceContact: validated.serviceContact,
    summary: validated.summary,
    title: validated.title,
    updatedAt: params.now,
    updatedBy: params.actor,
    version: validated.version,
  });

  await recordAuditLog(ctx, {
    action: "LEGAL_DOCUMENT_UPDATED",
    actor: params.actor,
    detail: `发布自定义用户协议（版本 ${validated.version}，生效日期 ${validated.effectiveDate}）`,
    resourceId: insertedId,
    resourceType: "legalDocument",
  });

  return {
    content: validated.content,
    contentHash,
    docKey: USER_AGREEMENT_DOC_KEY,
    effectiveDate: validated.effectiveDate,
    isCustomized: true,
    operatorName: validated.operatorName,
    serviceContact: validated.serviceContact,
    summary: validated.summary,
    title: validated.title,
    updatedAt: params.now,
    updatedBy: params.actor,
    version: validated.version,
  };
};

export const resetUserAgreementTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
  },
): Promise<UserAgreementView> => {
  const existing = await ctx.db
    .query("legalDocuments")
    .withIndex("by_doc_key", (q) => q.eq("docKey", USER_AGREEMENT_DOC_KEY))
    .unique();

  if (existing !== null) {
    await ctx.db.delete("legalDocuments", existing._id);
    await recordAuditLog(ctx, {
      action: "LEGAL_DOCUMENT_UPDATED",
      actor: params.actor,
      detail: "恢复用户协议为系统默认模板",
      resourceId: existing._id,
      resourceType: "legalDocument",
    });
  }

  return await buildDefaultUserAgreementView();
};
