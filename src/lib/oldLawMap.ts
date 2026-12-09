/**
 * 旧民商事单行法（2021年1月1日废止）高频条文 ↔ 《民法典》新条文沿革对照表
 * 解决普通律师阅读 2021 年以前指导案例/最高法公报/旧判决书时“看到旧法条号不知对应现行哪一条及规则是否已反转”的痛点！
 */
export interface OldLawMappingEntry {
  oldLawName: string; // 如 "合同法"
  oldArticleNo: number;
  civilArticleNo: number;
  changeTag: '重大反转' | '规则升级' | '核心承继';
  evolutionNote: string;
}

export const OLD_LAW_MAPPINGS: OldLawMappingEntry[] = [
  // 原《合同法》高频条文
  {
    oldLawName: '合同法',
    oldArticleNo: 42,
    civilArticleNo: 500,
    changeTag: '核心承继',
    evolutionNote: '原《合同法》第42条（缔约过失责任）承继为《民法典》第500条，赔偿范围限于信赖利益损失。',
  },
  {
    oldLawName: '合同法',
    oldArticleNo: 50,
    civilArticleNo: 504,
    changeTag: '规则升级',
    evolutionNote: '原《合同法》第50条（越权代表）升级为《民法典》第504条，需结合《总则编解释》第21条及《担保制度解释》第7-9条审查法定代表人越权担保时的相对人合理审查义务。',
  },
  {
    oldLawName: '合同法',
    oldArticleNo: 52,
    civilArticleNo: 153,
    changeTag: '重大反转',
    evolutionNote: '【高频变化】原《合同法》第52条“五种合同无效事由”已拆分重构！现行不再有“以合法形式掩盖非法目的”（改为第146条通谋虚伪无效+隐藏行为单独判断），“损害社会公共利益”改为违背公序良俗（第153条第2款），恶意串通见第154条！',
  },
  {
    oldLawName: '合同法',
    oldArticleNo: 54,
    civilArticleNo: 147,
    changeTag: '重大反转',
    evolutionNote: '原《合同法》第54条可撤销事由拆分至《民法典》第147-151条；注意“变更权”已被彻底删除（当事人只能请求撤销，不能请求变更），且重大误解除斥期间由1年缩短为90日（第152条）！',
  },
  {
    oldLawName: '合同法',
    oldArticleNo: 60,
    civilArticleNo: 509,
    changeTag: '规则升级',
    evolutionNote: '原《合同法》第60条全面履行与诚实信用附随义务升级为《民法典》第509条，新增第3款绿色原则义务。',
  },
  {
    oldLawName: '合同法',
    oldArticleNo: 66,
    civilArticleNo: 525,
    changeTag: '核心承继',
    evolutionNote: '原《合同法》第66-68条（同时履行抗辩权、先履行抗辩权、不安抗辩权）依次对应《民法典》第525、526、527条。',
  },
  {
    oldLawName: '合同法',
    oldArticleNo: 73,
    civilArticleNo: 535,
    changeTag: '规则升级',
    evolutionNote: '原《合同法》第73条（债权人代位权）升级至《民法典》第535-537条，新增第536条保存行为及《合同编通则解释》第33-41条穿透次债务人管辖规则。',
  },
  {
    oldLawName: '合同法',
    oldArticleNo: 74,
    civilArticleNo: 538,
    changeTag: '规则升级',
    evolutionNote: '原《合同法》第74条（债权人撤销权）扩充为《民法典》第538-542条，扩大了恶意受让与高价收购情形，并明确债权人行使撤销权的必要律师费由债务人负担（第540条）。',
  },
  {
    oldLawName: '合同法',
    oldArticleNo: 80,
    civilArticleNo: 546,
    changeTag: '核心承继',
    evolutionNote: '原《合同法》第80条（债权转让通知）对应《民法典》第546条；注意禁止债权转让特约对善意受让人的效力已在第545条第2款重大革新。',
  },
  {
    oldLawName: '合同法',
    oldArticleNo: 94,
    civilArticleNo: 563,
    changeTag: '规则升级',
    evolutionNote: '原《合同法》第94条（法定解除权）升级为《民法典》第563条，新增第2款“不定期继续性合同当事人可随时解除（需给合理准备期）”，并在第580条第2款确立合同僵局司法终止规则。',
  },
  {
    oldLawName: '合同法',
    oldArticleNo: 96,
    civilArticleNo: 565,
    changeTag: '规则升级',
    evolutionNote: '原《合同法》第96条（通知解除与异议）升级为《民法典》第565条，新增第2款“直接以提起诉讼或申请仲裁方式主张解除合同，诉状副本送达对方时合同解除”！',
  },
  {
    oldLawName: '合同法',
    oldArticleNo: 107,
    civilArticleNo: 577,
    changeTag: '核心承继',
    evolutionNote: '原《合同法》第107条（违约责任总括请求权基础）完整承继为《民法典》第577条。',
  },
  {
    oldLawName: '合同法',
    oldArticleNo: 113,
    civilArticleNo: 584,
    changeTag: '核心承继',
    evolutionNote: '原《合同法》第113条（可得利益与可预见性规则）对应《民法典》第584条，具体计算公式见《合同编通则解释》第60-63条（替代原2009指导意见）。',
  },
  {
    oldLawName: '合同法',
    oldArticleNo: 114,
    civilArticleNo: 585,
    changeTag: '核心承继',
    evolutionNote: '原《合同法》第114条（约定违约金及过高调减）对应《民法典》第585条，30%调减标准与恶意违约不予调减见《合同编通则解释》第64-66条。',
  },
  {
    oldLawName: '合同法',
    oldArticleNo: 116,
    civilArticleNo: 588,
    changeTag: '规则升级',
    evolutionNote: '原《合同法》第116条（定金与违约金择一适用）升级为《民法典》第588条，新增第2款“定金不足以弥补一方违约造成的损失的，对方可以请求赔偿超过定金数额的损失”！',
  },
  {
    oldLawName: '合同法',
    oldArticleNo: 286,
    civilArticleNo: 807,
    changeTag: '规则升级',
    evolutionNote: '原《合同法》第286条（建设工程价款优先受偿权）对应《民法典》第807条，行使期限已由《建工解释（一）》第41条延长为自应付款之日起 18 个月！',
  },
  {
    oldLawName: '合同法',
    oldArticleNo: 402,
    civilArticleNo: 925,
    changeTag: '核心承继',
    evolutionNote: '原《合同法》第402、403条（隐名代理/间接代理）对应《民法典》第925、926条。',
  },
  // 原《担保法》高频条文（多处颠覆性反转！）
  {
    oldLawName: '担保法',
    oldArticleNo: 19,
    civilArticleNo: 686,
    changeTag: '重大反转',
    evolutionNote: '【颠覆性反转！】原《担保法》第19条规定保证方式约定不明推定为“连带责任保证”，《民法典》第686条第2款彻底反转为推定“一般保证”！审合同和看旧案例务必警惕时间效力分界（2021.1.1）！',
  },
  {
    oldLawName: '担保法',
    oldArticleNo: 25,
    civilArticleNo: 692,
    changeTag: '规则升级',
    evolutionNote: '原《担保法》第25、26条及担保法解释“约定不明2年保证期间”已废止！《民法典》第692条第2款统一规定：没有约定或者约定不明确的（含“直至本息还清”），保证期间一律为主债务履行期届满之日起 6 个月！',
  },
  {
    oldLawName: '担保法',
    oldArticleNo: 91,
    civilArticleNo: 586,
    changeTag: '核心承继',
    evolutionNote: '原《担保法》第91条（定金不得超过主合同标的额20%）并入《民法典》合同编第586条第2款。',
  },
  // 原《物权法》高频条文
  {
    oldLawName: '物权法',
    oldArticleNo: 15,
    civilArticleNo: 215,
    changeTag: '核心承继',
    evolutionNote: '原《物权法》第15条（物权变动与合同效力区分原则）对应《民法典》第215条。',
  },
  {
    oldLawName: '物权法',
    oldArticleNo: 106,
    civilArticleNo: 311,
    changeTag: '核心承继',
    evolutionNote: '原《物权法》第106条（善意取得三要件）对应《民法典》第311条，细化标准见《物权编解释（一）》第14-20条。',
  },
  {
    oldLawName: '物权法',
    oldArticleNo: 176,
    civilArticleNo: 392,
    changeTag: '核心承继',
    evolutionNote: '原《物权法》第176条（混合担保实现顺位与追偿）对应《民法典》第392条；第三人担保人之间能否相互追偿详见《担保制度解释》第13条。',
  },
  {
    oldLawName: '物权法',
    oldArticleNo: 191,
    civilArticleNo: 406,
    changeTag: '重大反转',
    evolutionNote: '【颠覆性反转！】原《物权法》第191条规定抵押期间未经抵押权人同意不得转让抵押财产；《民法典》第406条反转为“抵押期间抵押人可以转让抵押财产，抵押权不受影响（追及力）”，除非已办理禁止转让预告/受让人查询可见登记！',
  },
  // 原《侵权责任法》高频条文
  {
    oldLawName: '侵权责任法',
    oldArticleNo: 6,
    civilArticleNo: 1165,
    changeTag: '核心承继',
    evolutionNote: '原《侵权责任法》第6条（过错责任与过错推定一般条款）对应《民法典》第1165条。',
  },
  {
    oldLawName: '侵权责任法',
    oldArticleNo: 24,
    civilArticleNo: 1186,
    changeTag: '重大反转',
    evolutionNote: '原《侵权责任法》第24条公平分担规则被《民法典》第1186条限缩为“依照法律的规定由双方分担损失”，防止“和稀泥式”泛化适用，同时新增第1176条文体活动自甘风险免责！',
  },
  {
    oldLawName: '侵权责任法',
    oldArticleNo: 34,
    civilArticleNo: 1191,
    changeTag: '规则升级',
    evolutionNote: '原《侵权责任法》第34条（用人单位替代责任）升级为《民法典》第1191条，明确单位承担责任后对有“故意或者重大过失”的工作人员享有追偿权！',
  },
  {
    oldLawName: '侵权责任法',
    oldArticleNo: 36,
    civilArticleNo: 1194,
    changeTag: '规则升级',
    evolutionNote: '原《侵权责任法》第36条（网络侵权避风港与红旗规则）扩充细化为《民法典》第1194-1197条（完整“通知—转送—反通知—等待期”闭环）。',
  },
];

const BY_CIVIL_NO = new Map<number, OldLawMappingEntry[]>();
for (const entry of OLD_LAW_MAPPINGS) {
  const list = BY_CIVIL_NO.get(entry.civilArticleNo) || [];
  list.push(entry);
  BY_CIVIL_NO.set(entry.civilArticleNo, list);
}

export function getOldLawMappingsForCivilArticle(articleNo: number): OldLawMappingEntry[] {
  return BY_CIVIL_NO.get(articleNo) || [];
}

/**
 * 在 ⌘K 搜索框中支持直接输入 "合同法52"、"担保法 19"、"物权法第191条" 精准反查现行《民法典》条文
 */
export function matchOldLawQuery(query: string): OldLawMappingEntry[] {
  const q = query.trim().replace(/[《》\s]/g, '');
  if (!q) return [];
  const m = q.match(/^(?:原)?(合同法|担保法|物权法|侵权责任法|侵权法)(?:第)?(\d{1,3})(?:条)?$/);
  if (m) {
    const lawPrefix = m[1] === '侵权法' ? '侵权责任法' : m[1];
    const no = Number(m[2]);
    return OLD_LAW_MAPPINGS.filter(
      (e) => e.oldLawName === lawPrefix && e.oldArticleNo === no
    );
  }
  return OLD_LAW_MAPPINGS.filter(
    (e) =>
      `${e.oldLawName}${e.oldArticleNo}`.includes(q) ||
      `${e.oldLawName}第${e.oldArticleNo}条`.includes(q)
  );
}
